"""Frontend and static asset routes."""

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from core.config import DATA_DIR, FRONTEND_DIR


def register_static_routes(app: FastAPI):
    """Mount frontend assets and serve the main HTML entry points."""
    app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")
    app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    @app.get("/")
    def serve_frontend():
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/favicon.ico")
    def serve_favicon():
        return FileResponse(FRONTEND_DIR / "BlackCatSheriff.ico")
