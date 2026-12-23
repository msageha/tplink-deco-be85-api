"""FastAPI 層: routes / models / service と、web UI の配信 (web)、要求とは別に繰り返す処理 (background)。"""

from api.background import run_speedtests, ship_logs
from api.routes import router
from api.service import ClientService
from api.web import WebFiles

__all__ = [
    "ClientService",
    "WebFiles",
    "router",
    "run_speedtests",
    "ship_logs",
]
