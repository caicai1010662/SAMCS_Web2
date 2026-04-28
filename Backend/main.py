import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
import uvicorn
import os

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")

ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")
TEMPLATE_PATH = os.path.join(DATA_DIR, "template_volume_10um.npy")

app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")

print(">>> 正在启动 SAMCS 医疗导航引擎 (双数据流模式)...")

try:
    annotation_mmap = np.load(ANNOTATION_PATH, mmap_mode='r')
    template_mmap = np.load(TEMPLATE_PATH, mmap_mode='r')
    print(f">>> 映射成功！图谱维度: {template_mmap.shape}")
except Exception as e:
    print(f">>> 致命错误：读取大文件失败！报错详情: {e}")

@app.get("/get_voxel")
def get_voxel(x: int, y: int, z: int):
    try:
        region_id = int(annotation_mmap[x, y, z])
        return {"status": "success", "region_id": region_id}
    except Exception:
        return {"status": "error", "message": "坐标越界"}

@app.get("/get_slice")
def get_slice(ap: int):
    try:
        slice_2d = template_mmap[ap, :, :]
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")
    except Exception:
        return Response(content=b"", status_code=500)

# 【新增】：切出彩色标注矩阵的接口
@app.get("/get_annotation_slice")
def get_annotation_slice(ap: int):
    try:
        anno_slice = annotation_mmap[ap, :, :]
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")
    except Exception:
        return Response(content=b"", status_code=500)

if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)