"""FastAPI route registration helpers."""

from routes.regions import register_region_routes
from routes.slices import register_slice_routes
from routes.static import register_static_routes

__all__ = [
    "register_region_routes",
    "register_slice_routes",
    "register_static_routes",
]
