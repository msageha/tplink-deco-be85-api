"""
この API が出す Prometheus のメトリクス、それを Prometheus から読み戻す推移、Deco のログの Loki への送信。
FastAPI 層には依存しない。

メトリクスの名前と意味はこのパッケージが決める。推移は、/api/metrics を scrape している Prometheus に
その名前で問い合わせて読むので、Prometheus 側の設定 (job・ラベル・exporter) には依存しない。
"""

from monitoring.exceptions import (
    LokiError,
    LokiRejectedError,
    PrometheusConnectionError,
    PrometheusError,
)
from monitoring.exposition import CONTENT_TYPE, ClientTraffic, NetworkStatus, render
from monitoring.logs import LogCursor, read_new_logs
from monitoring.loki import LokiClient
from monitoring.models import History, HistoryRange
from monitoring.prometheus import PrometheusClient

__all__ = [
    "CONTENT_TYPE",
    "ClientTraffic",
    "History",
    "HistoryRange",
    "LogCursor",
    "LokiClient",
    "LokiError",
    "LokiRejectedError",
    "NetworkStatus",
    "PrometheusClient",
    "PrometheusConnectionError",
    "PrometheusError",
    "read_new_logs",
    "render",
]
