"""
前端静态资源路由。

不依赖体数据 mmap，在 _bootstrap() 之前即可注册，
使 /models 路径在脑图谱加载期间也可访问。
"""

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from core.config import DATA_DIR, FRONTEND_DIR


def register_static_routes(app: FastAPI):
    """
    挂载前端静态目录并注册入口路由。

    静态目录 (StaticFiles):
        /models → Data/     脑模型 GLB 文件
        /css    → Frontend/css/
        /js     → Frontend/js/

    显式路由:
        GET /          → 主页面 index.html
        GET /favicon.ico → 网站图标
    """
    app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")
    app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    @app.get("/")
    def serve_frontend():
        """SAMCS 主页面入口"""
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/favicon.ico")
    def serve_favicon():
        """黑猫警长图标 🐱"""
        return FileResponse(FRONTEND_DIR / "BlackCatSheriff.ico")
