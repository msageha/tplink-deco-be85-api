"""PrometheusClient: Prometheus の HTTP API から、/api/metrics が出した値の推移を読む。"""

import math
from datetime import UTC, datetime, timedelta
from http import HTTPStatus

import requests
from pydantic import ValidationError

from monitoring.exceptions import PrometheusConnectionError, PrometheusError
from monitoring.exposition import GAUGES
from monitoring.models import (
    History,
    HistoryPoint,
    HistoryRange,
    QueryErrorResponse,
    QueryRangeResponse,
)

_EPOCH = datetime.fromtimestamp(0, UTC)
# 期間の長さによらず、グラフに描く点を 1 系列あたりこの数にする。
_POINTS = 360
# 各点はその時刻から遡る区間の平均で、区間は点の間隔と同じ長さにする。ただし、scrape の間隔を知らずに各区間が
# sample を含むよう、Prometheus が直近の sample を探す既定の範囲 (lookback delta) より短くしない。
# scrape の間隔がこれより長いと、短い期間の推移は sample の無い区間で途切れる。
_MIN_WINDOW = timedelta(minutes=5)
# 推移の問い合わせで、各系列に History のフィールド名を付けるラベル。
_FIELD_LABEL = "field"


def _history_query(window: timedelta) -> str:
    """全メトリクスの推移を 1 回で読む PromQL。各系列は _FIELD_LABEL のラベルで History のフィールドを示す。"""
    seconds = int(window.total_seconds())
    # avg_over_time はメトリクス名を落とすので、系列を見分けるラベルを label_replace で付ける。
    # 同じ Deco を job やラベルを変えて scrape し直すと別の系列になるので、max で 1 本にまとめる。
    # 同じ時刻に複数の系列があるのは、同じ Deco を二重に scrape しているか、複数の Deco を記録しているとき。
    return " or ".join(
        f'label_replace(max(avg_over_time({gauge.name}[{seconds}s])), "{_FIELD_LABEL}", "{gauge.field}", "", "")'
        for gauge in GAUGES
    )


class PrometheusClient:
    """1 つの Prometheus に対する同期クライアント。接続を持ち回らないので並行に使える。"""

    def __init__(self, url: str, *, timeout: int) -> None:
        self._url = url.rstrip("/")
        self._timeout = timeout

    def history(self, span: HistoryRange) -> History:
        """
        今から span だけ遡った期間の推移を読む。

        点は、点の間隔の倍数の UNIX 時刻に置き、期間は今以前で最も新しい点で終わる。

        Raises:
            PrometheusConnectionError: Prometheus へ到達できない。
            PrometheusError: Prometheus がエラーを返した、または応答が推移の問い合わせの結果の形をしていない。
        """
        step = span.duration // _POINTS
        # 今の時刻を端にすると、読むたびに全点の時刻と平均を取る区間がずれ、記録が同じでも値が変わる。
        now = datetime.now(UTC)
        end = now - (now - _EPOCH) % step
        start = end - span.duration
        params = {
            "query": _history_query(max(step, _MIN_WINDOW)),
            "start": start.timestamp(),
            "end": end.timestamp(),
            "step": step.total_seconds(),
        }
        # 例外の文は認証の無い API が detail にそのまま返すので、PROMETHEUS_URL の path に入りうる認証情報を
        # 含みうるもの (要求の URL を含む requests の例外の文と、Prometheus の前の reverse proxy が要求の path を
        # 書きうる応答の本文) は入れない。
        try:
            resp = requests.get(
                f"{self._url}/api/v1/query_range", params=params, timeout=self._timeout
            )
        except requests.RequestException as err:
            # requests の例外は要求の URL (PROMETHEUS_URL の認証情報) を持つので、連鎖させない。
            raise PrometheusConnectionError(
                f"Cannot reach Prometheus: {type(err).__name__}"
            ) from None
        if not HTTPStatus.OK <= resp.status_code < HTTPStatus.MULTIPLE_CHOICES:
            # error の文は任意の文字列なので、Prometheus が列挙した値の errorType だけを出す。
            try:
                failure = QueryErrorResponse.model_validate_json(resp.content)
            except ValidationError:
                reason = ""
            else:
                reason = f": {failure.error_type}"
            raise PrometheusError(f"HTTP {resp.status_code} from Prometheus{reason}")
        try:
            result = QueryRangeResponse.model_validate_json(resp.content).data.result
        except ValidationError as err:
            raise PrometheusError(
                "Unexpected query_range response from Prometheus"
            ) from err

        series: dict[str, list[HistoryPoint]] = {gauge.field: [] for gauge in GAUGES}
        for matrix in result:
            field = matrix.metric.get(_FIELD_LABEL, "")
            # max(...) で 1 本にまとめているので、フィールドごとに値が無ければ 0 本、あれば 1 本になる。
            if field not in series or series[field]:
                raise PrometheusError("Unexpected series in the query_range response")
            # JSON で表せない NaN・±Inf は、値の無い時刻として扱う。
            series[field] = [
                HistoryPoint(time=time, value=value)
                for time, value in matrix.values
                if math.isfinite(value)
            ]
        return History(
            start=start,
            end=end,
            step_seconds=int(step.total_seconds()),
            **series,
        )
