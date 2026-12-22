"""LokiClient: Deco のログの行を Loki の push API へ送る。"""

from collections.abc import Sequence
from http import HTTPStatus

import requests

from monitoring.exceptions import LokiError, LokiRejectedError
from monitoring.logs import LogEntry
from monitoring.models import LokiPush, LokiStream

# 全ストリームに付けるラベル。Grafana はこのラベルを送り元のサービスとして扱う。
_SERVICE_NAME = "deco"


class LokiClient:
    """1 つの Loki に対する同期クライアント。接続を持ち回らないので並行に使える。"""

    def __init__(self, url: str, *, timeout: int) -> None:
        self._url = url.rstrip("/")
        self._timeout = timeout

    def push(self, entries: Sequence[LogEntry]) -> None:
        """
        entries を重要度 (level のラベル) ごとのストリームにして送る。

        Raises:
            LokiRejectedError: Loki が一部の行を受け付けなかった (ほかの行は記録した)。
            LokiError: Loki へ到達できない、または Loki が要求を受け付けなかった。
        """
        streams: dict[str, list[tuple[str, str]]] = {}
        for entry in entries:
            streams.setdefault(entry.level, []).append((str(entry.time_ns), entry.line))
        body = LokiPush(
            streams=[
                LokiStream(
                    stream={"service_name": _SERVICE_NAME, "level": level},
                    values=values,
                )
                for level, values in streams.items()
            ]
        )
        # 例外の文はログに出るので、LOKI_URL に入りうる認証情報を含みうるもの (要求の URL を含む requests の
        # 例外の文と、Loki の前の reverse proxy が要求の path を書きうる応答の本文) は入れない。
        try:
            resp = requests.post(
                f"{self._url}/loki/api/v1/push",
                data=body.model_dump_json(),
                headers={"Content-Type": "application/json"},
                timeout=self._timeout,
            )
        except requests.RequestException as err:
            # requests の例外は要求の URL (LOKI_URL の認証情報) を持つので、連鎖させない。
            raise LokiError(f"Cannot reach Loki: {type(err).__name__}") from None
        # Loki は受け付けない行 (保持する範囲より古い行など) があると 400 を返し、ほかの行は記録する。
        # 401・404・429 などは設定や一時的な状態の失敗なので、送り直せば届きうる。
        if resp.status_code == HTTPStatus.BAD_REQUEST:
            raise LokiRejectedError("Loki rejected some log lines (HTTP 400)")
        # 2xx でも 204 (と 200) 以外は記録していない (取り込みを止めている間の 260 など)。
        if resp.status_code not in {HTTPStatus.OK, HTTPStatus.NO_CONTENT}:
            raise LokiError(f"HTTP {resp.status_code} from Loki")
