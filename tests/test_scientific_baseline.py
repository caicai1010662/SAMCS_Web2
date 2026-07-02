import unittest
import importlib.util
from unittest.mock import patch

import numpy as np

from core.coord import (
    AP_SIZE,
    DV_SIZE,
    ML_SIZE,
    BREGMA_CCF,
    bregma_slice_grid,
    bregma_to_ccf,
    ccf_to_bregma,
    probe_aligned_slice_grid,
)
from core.probe_sampling import _compute_probe_direction
from core.slice_rendering import label_components, render_slice_rgba


class ScientificBaselineTests(unittest.TestCase):
    def test_bregma_origin_round_trips_to_ccf_origin(self):
        ap, dv, ml = ccf_to_bregma(BREGMA_CCF[0], BREGMA_CCF[1], BREGMA_CCF[2])
        self.assertLess(abs(float(ap)), 1e-9)
        self.assertLess(abs(float(dv)), 1e-9)
        self.assertLess(abs(float(ml)), 1e-9)

        ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(
            np.array([0.0]),
            np.array([0.0]),
            np.array([0.0]),
        )
        self.assertLessEqual(abs(int(ccf_ap[0]) - int(round(BREGMA_CCF[0]))), 1)
        self.assertLessEqual(abs(int(ccf_dv[0]) - int(round(BREGMA_CCF[1]))), 1)
        self.assertLessEqual(abs(int(ccf_ml[0]) - int(round(BREGMA_CCF[2]))), 1)

    def test_bregma_slice_grid_shapes_are_stable(self):
        coronal = bregma_slice_grid(
            "coronal", ap_mm=0, ml_mm=0, dv_mm=0, bregma_lambda_distance_mm=4.1
        )
        self.assertEqual(coronal[0].shape, (DV_SIZE, ML_SIZE))

        sagittal = bregma_slice_grid(
            "sagittal", ap_mm=0, ml_mm=0, dv_mm=0, bregma_lambda_distance_mm=4.1
        )
        self.assertEqual(sagittal[0].shape, (DV_SIZE, AP_SIZE))

        horizontal = bregma_slice_grid(
            "horizontal", ap_mm=0, ml_mm=0, dv_mm=0, bregma_lambda_distance_mm=4.1
        )
        self.assertEqual(horizontal[0].shape, (AP_SIZE, ML_SIZE))

    def test_probe_geometry_baseline(self):
        self.assertTrue(np.allclose(_compute_probe_direction(90, 0), (0.0, 1.0, 0.0), atol=1e-12))
        self.assertTrue(np.allclose(_compute_probe_direction(0, 0), (1.0, 0.0, 0.0), atol=1e-12))

        probe_grid = probe_aligned_slice_grid(
            0, 0, 0, pitch_deg=90, rotation_deg=0, bregma_lambda_distance_mm=4.1
        )
        self.assertEqual(probe_grid[0].shape, (DV_SIZE, ML_SIZE))

    def test_render_slice_rgba_preserves_annotation_alpha_and_template_gray(self):
        template = np.array([[0, 100], [200, 400]], dtype=np.uint16)
        annotation = np.array([[0, 1], [2, 3]], dtype=np.uint16)

        template_rgba = render_slice_rgba(template, annotation, "template")
        self.assertEqual(template_rgba.shape, (2, 2, 4))
        self.assertEqual(template_rgba[0, 0, 3], 0)
        self.assertEqual(template_rgba[0, 1, 3], 0)
        self.assertEqual(template_rgba[1, 0, 3], 255)
        self.assertEqual(template_rgba[1, 1, 3], 255)
        self.assertEqual(template_rgba[0, 1, 0], 80)
        self.assertEqual(template_rgba[1, 1, 0], 255)

        annotation_rgba = render_slice_rgba(template, annotation, "annotation")
        self.assertEqual(annotation_rgba[1, 0, 3], 255)
        self.assertEqual(annotation_rgba[1, 1, 3], 255)
        self.assertTrue(np.any(annotation_rgba[1, 0, :3] != annotation_rgba[1, 1, :3]))

    def test_label_components_are_connected_component_metadata(self):
        annotation = np.zeros((8, 8), dtype=np.uint16)
        annotation[1:3, 1:3] = 10
        annotation[5:7, 5:7] = 10
        annotation[2:5, 5] = 20

        components = label_components(annotation, min_area=1)

        region10 = [component for component in components if component["regionId"] == 10]
        self.assertEqual(len(region10), 2)

        for component in components:
            self.assertGreaterEqual(component["area"], 1)
            self.assertLessEqual(component["minX"], component["anchorX"])
            self.assertLessEqual(component["anchorX"], component["maxX"])
            self.assertLessEqual(component["minY"], component["anchorY"])
            self.assertLessEqual(component["anchorY"], component["maxY"])
            self.assertEqual(annotation[component["anchorY"], component["anchorX"]], component["regionId"])

    def test_lightweight_api_contracts(self):
        if (
            importlib.util.find_spec("fastapi") is None or
            importlib.util.find_spec("httpx") is None
        ):
            self.skipTest("fastapi/httpx not installed")

        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from routes.regions import register_region_routes
        from routes.slices import register_slice_routes

        template = np.arange(4 * 3 * 5, dtype=np.uint16).reshape((4, 3, 5))
        annotation = np.zeros((4, 3, 5), dtype=np.uint16)
        annotation[1:3, 1:3, 1:4] = 7

        def fake_bregma_slice(volume, plane, ap, ml, dv, bregma_lambda_distance):
            if plane == "coronal":
                return volume[1, :, :]
            if plane == "sagittal":
                return volume[:, :, 2].T
            return volume[:, 1, :]

        def fake_probe_slice(volume, ap, ml, dv, pitch, rotation, bregma_lambda_distance):
            return volume[1, :, :]

        with patch("routes.slices.get_bregma_aligned_slice", fake_bregma_slice), \
                patch("routes.slices.get_probe_aligned_slice", fake_probe_slice):
            app = FastAPI()
            register_slice_routes(app, template, annotation)
            register_region_routes(app, annotation)
            client = TestClient(app)

            raw = client.get("/get_slice?plane=coronal&ap=1&ml=0&dv=0")
            self.assertEqual(raw.status_code, 200)
            self.assertEqual(len(raw.content), template[1, :, :].size * np.dtype(np.uint16).itemsize)

            voxel = client.get("/get_voxel?x=1&y=1&z=1")
            self.assertEqual(voxel.status_code, 200)
            self.assertEqual(voxel.json(), {"status": "success", "region_id": 7})

            components = client.get("/get_slice_label_components?plane=coronal&ap=0&min_area=1")
            self.assertEqual(components.status_code, 200)
            component = components.json()["components"][0]
            self.assertEqual(component["regionId"], 7)
            self.assertGreaterEqual(component["area"], 1)
            self.assertLessEqual(component["minX"], component["anchorX"])
            self.assertLessEqual(component["anchorX"], component["maxX"])
            self.assertLessEqual(component["minY"], component["anchorY"])
            self.assertLessEqual(component["anchorY"], component["maxY"])

            rendered = client.get("/get_rendered_slice?plane=coronal&ap=0&mode=annotation")
            self.assertEqual(rendered.status_code, 200)
            self.assertEqual(len(rendered.content), template[1, :, :].size * 4)

            probe = client.get("/get_probe_slice?ap=0&ml=0&dv=0&pitch=45&rotation=30")
            self.assertEqual(probe.status_code, 200)
            self.assertEqual(len(probe.content), template[1, :, :].size * np.dtype(np.uint16).itemsize)


if __name__ == "__main__":
    unittest.main()
