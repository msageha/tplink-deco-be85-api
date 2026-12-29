"""
推移の応答モデルと、Prometheus・Loki の HTTP API の要求・応答の形。

History は PrometheusClient が返す値で、FastAPI の応答にそのまま使える。
QueryRangeResponse・QueryErrorResponse は Prometheus の /api/v1/query_range の成功・失敗の応答の形で、
PrometheusClient が応答の検証に使う。LokiPush は Loki の /loki/api/v1/push の要求の本文。
"""

from datetime import timedelta
from enum import StrEnum
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class HistoryRange(StrEnum):
    """推移を読む直近の期間の長さ。"""

    HOURS_6 = "6h"
    HOURS_24 = "24h"
    DAYS_7 = "7d"
    DAYS_30 = "30d"

    @property
    def duration(self) -> timedelta:
        return _DURATIONS[self]


_DURATIONS = {
    HistoryRange.HOURS_6: timedelta(hours=6),
    HistoryRange.HOURS_24: timedelta(hours=24),
    HistoryRange.DAYS_7: timedelta(days=7),
    HistoryRange.DAYS_30: timedelta(days=30),
}


class _ResponseModel(BaseModel):
    # OpenAPI の応答の schema でも全項目を必須にする。
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class HistoryPoint(_ResponseModel):
    time: AwareDatetime = Field(description="時刻 (UTC)")
    value: float = Field(description="この時刻までの区間の平均")


class History(_ResponseModel):
    """
    ネットワークの状態の推移。各項目は時刻の昇順の点の並び。

    Prometheus に値が無い時刻 (Deco やこの API が止まっていた間・Prometheus の保持期間より前) は点を含まない。
    """

    start: AwareDatetime = Field(description="期間の始まり (UTC)")
    end: AwareDatetime = Field(
        description="期間の終わり (UTC)。点を置く時刻のうち、今以前で最も新しいもの"
    )
    step_seconds: int = Field(
        description="点の間隔 (秒)。点はこの倍数の UNIX 時刻に置く。隣り合う点がこれより離れていれば、その間は値が無い"
    )
    internet_online: list[HistoryPoint] = Field(
        description="インターネットにつながっていた割合 (0〜1)"
    )
    online_nodes: list[HistoryPoint] = Field(description="オンラインの Deco の台数")
    online_clients: list[HistoryPoint] = Field(description="オンラインの端末の台数")
    cpu_usage_ratio: list[HistoryPoint] = Field(description="Deco の CPU 使用率 (0〜1)")
    memory_usage_ratio: list[HistoryPoint] = Field(
        description="Deco のメモリ使用率 (0〜1)"
    )
    down_kbps: list[HistoryPoint] = Field(
        description="オンラインの端末の下りの通信量の合計 (kbps)"
    )
    up_kbps: list[HistoryPoint] = Field(
        description="オンラインの端末の上りの通信量の合計 (kbps)"
    )
    speedtest_down_kbps: list[HistoryPoint] = Field(
        description="その時点で直近のスピードテストの下りの速度 (kbps)"
    )
    speedtest_up_kbps: list[HistoryPoint] = Field(
        description="その時点で直近のスピードテストの上りの速度 (kbps)"
    )


class _MatrixSeries(BaseModel):
    metric: dict[str, str]
    # Prometheus は [UNIX 時刻 (秒), 値の文字列] で返し、pydantic が時刻と float に変換する。値は NaN・±Inf のこともある。
    values: list[tuple[AwareDatetime, float]]


class _MatrixData(BaseModel):
    result_type: Literal["matrix"] = Field(alias="resultType")
    result: list[_MatrixSeries]


class QueryRangeResponse(BaseModel):
    """/api/v1/query_range の成功の応答 (https://prometheus.io/docs/prometheus/latest/querying/api/)。"""

    status: Literal["success"]
    data: _MatrixData


class QueryErrorResponse(BaseModel):
    """/api/v1/query_range の失敗の応答。"""

    status: Literal["error"]
    error_type: Literal[
        "timeout",
        "canceled",
        "execution",
        "bad_data",
        "internal",
        "unavailable",
        "not_found",
        "not_acceptable",
    ] = Field(alias="errorType")


class LokiStream(BaseModel):
    """同じラベルを持つログ行の並び。"""

    stream: dict[str, str] = Field(description="ラベル")
    # [UNIX 時刻 (ナノ秒) の文字列, ログの行]。
    values: list[tuple[str, str]] = Field(description="時刻とログの行")


class LokiPush(BaseModel):
    """/loki/api/v1/push の JSON の本文 (https://grafana.com/docs/loki/latest/reference/loki-http-api/#ingest-logs)。"""

    streams: list[LokiStream] = Field(description="ラベルごとのログ行")
