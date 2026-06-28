"""
路由注册包  -  FastAPI HTTP 端点。

本包包含三个子模块：
    static.py   -  前端静态资源和页面入口（无数据依赖）
    slices.py   -  切片 API（依赖 template_volume + annotation_volume）
    regions.py  -  脑区查询 API（依赖 annotation_volume）

所有子模块均采用「函数式注册」模式：
    对外暴露 register_xxx_routes(app, ...) 函数，
    由 main.py 的 _bootstrap() 统一调用。
    这使路由模块本身不持有全局状态，便于单元测试。
"""

from routes.regions import register_region_routes
from routes.slices import register_slice_routes
from routes.static import register_static_routes

__all__ = [
    "register_region_routes",
    "register_slice_routes",
    "register_static_routes",
]
