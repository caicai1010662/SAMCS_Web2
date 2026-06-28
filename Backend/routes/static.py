"""
前端静态资源路由。

本模块在 _bootstrap() 之前注册，不依赖体数据加载，
因此服务启动后立即可用，即使在脑图谱加载过程中也能访问
前端页面和 GLB 模型文件。

提供：
    - 3 个 StaticFiles 挂载点（/models、/css、/js）
    - 2 个显式路由（GET / 和 GET /favicon.ico）
"""

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from core.config import DATA_DIR, FRONTEND_DIR


def register_static_routes(app: FastAPI):
    """
    挂载前端静态资源目录并注册入口路由。

    StaticFiles 挂载（自动处理子路径）：
        /models -> Data/         脑模型 GLB 文件（brain_10um.glb 等）
        /css    -> Frontend/css/ 样式文件
        /js     -> Frontend/js/  JavaScript 模块

    显式路由（仅匹配精确路径，优先级高于 StaticFiles）：
        GET /           返回 index.html 主页面
        GET /favicon.ico 返回网站图标
    """
    app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")
    app.mount("/css", StaticFiles(directory=FRONTEND_DIR / "css"), name="css")
    app.mount("/js", StaticFiles(directory=FRONTEND_DIR / "js"), name="js")

    @app.get("/")
    def serve_frontend():
        """SAMCS 脑立体定位导航系统  -  主页面入口"""
        return FileResponse(FRONTEND_DIR / "index.html")

    @app.get("/favicon.ico")
    def serve_favicon():
        """黑猫警长网站图标"""
        return FileResponse(FRONTEND_DIR / "BlackCatSheriff.ico")
