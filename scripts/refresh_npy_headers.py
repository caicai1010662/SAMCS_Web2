"""Regenerate atlas .npy files with current NumPy headers.

The bundled Allen atlas files may contain Python 2-era NumPy headers, for
example shapes written as ``1320L``. Newer NumPy can read those files, but emits
a warning and does extra header parsing. This script rewrites the files with a
modern header while preserving the existing Fortran-order layout.
"""

from __future__ import annotations

import argparse
import os
import warnings
from pathlib import Path

import numpy as np


ATLAS_FILES = (
    "annotation_volume_10um_by_index.npy",
    "template_volume_10um.npy",
)


def warning_messages(path: Path) -> list[str]:
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        np.load(path, mmap_mode="r", allow_pickle=False)
    return [str(item.message) for item in caught]


def refresh_file(src: Path, dst: Path) -> None:
    if not src.is_file():
        raise FileNotFoundError(f"Source file not found: {src}")

    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_name(dst.name + ".tmp")
    if tmp.exists():
        tmp.unlink()

    print(f"Loading {src} with mmap...")
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        arr = np.load(src, mmap_mode="r", allow_pickle=False)

    print(
        "  source:"
        f" shape={arr.shape}"
        f" dtype={arr.dtype}"
        f" C={arr.flags['C_CONTIGUOUS']}"
        f" F={arr.flags['F_CONTIGUOUS']}"
        f" warnings={len(caught)}"
    )

    if not arr.flags["F_CONTIGUOUS"]:
        raise ValueError(f"Source array is not Fortran-contiguous: {src}")

    print(f"Saving {tmp}...")
    with tmp.open("wb") as handle:
        np.save(handle, arr)

    os.replace(tmp, dst)
    refreshed = np.load(dst, mmap_mode="r", allow_pickle=False)
    print(
        "  refreshed:"
        f" shape={refreshed.shape}"
        f" dtype={refreshed.dtype}"
        f" C={refreshed.flags['C_CONTIGUOUS']}"
        f" F={refreshed.flags['F_CONTIGUOUS']}"
        f" size={dst.stat().st_size}"
    )

    if refreshed.shape != arr.shape or refreshed.dtype != arr.dtype:
        raise ValueError(f"Refreshed file metadata mismatch: {dst}")
    if not refreshed.flags["F_CONTIGUOUS"]:
        raise ValueError(f"Refreshed file lost Fortran order: {dst}")

    new_warnings = warning_messages(dst)
    if new_warnings:
        raise ValueError(f"Refreshed file still emits warnings: {dst}: {new_warnings}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Rewrite atlas .npy files with current NumPy headers."
    )
    parser.add_argument(
        "--src-dir",
        type=Path,
        default=Path("data"),
        help="Directory containing the source .npy files.",
    )
    parser.add_argument(
        "--dst-dir",
        type=Path,
        default=Path("data") / "New",
        help="Directory where refreshed .npy files are written.",
    )
    args = parser.parse_args()

    for name in ATLAS_FILES:
        refresh_file(args.src_dir / name, args.dst_dir / name)

    print("Done. Refreshed .npy files are warning-free and Fortran-contiguous.")


if __name__ == "__main__":
    main()
