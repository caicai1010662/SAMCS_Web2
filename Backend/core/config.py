"""Backend path and runtime configuration."""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = BASE_DIR / "Backend"
DATA_DIR = BASE_DIR / "Data"
FRONTEND_DIR = BASE_DIR / "Frontend"

ANNOTATION_PATH = DATA_DIR / "annotation_volume_10um_by_index.npy"
TEMPLATE_PATH = DATA_DIR / "template_volume_10um.npy"

HOST = "127.0.0.1"
PORT = 8000
