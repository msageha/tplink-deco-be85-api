"""FastAPI 層: routes / models / service と、web UI の配信 (web)。"""

from api.routes import router
from api.service import DecoService
from api.web import WebFiles

__all__ = ["DecoService", "WebFiles", "router"]
