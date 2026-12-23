class PrometheusError(Exception):
    """Prometheus との通信・応答の失敗。"""


class PrometheusConnectionError(PrometheusError):
    """Prometheus へ到達できない (タイムアウト・接続拒否など)。"""


class LokiError(Exception):
    """Loki への送信の失敗。"""


class LokiRejectedError(LokiError):
    """Loki が要求の行を受け付けなかった (古すぎる行など)。同じ行を送り直しても受け付けない。"""
