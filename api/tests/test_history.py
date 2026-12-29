"""
GET /api/history: /api/metrics を scrape している Prometheus から、ネットワークの状態の推移を読む (README「推移」)。

今から range だけ遡った期間を 360 点前後で返し、各点はその時刻までの点の間隔 (5 分未満なら 5 分) の平均にする。
点は間隔の倍数の UNIX 時刻に置き、期間は今以前で最も新しい点で終わる。
各メトリクスは名前で探し、job やラベルによらず 1 本にまとめる (同じ時刻に複数あれば大きい方)。
Prometheus に値の無い時刻は点を含まない。Prometheus の失敗は 502 / 504 にする (README「エラー」)。
"""

import bisect
import copy
import itertools
import socket
import time
from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from tests.fake_tmp import FakeTmp
from tests.harness import (
    MONITORING_PASSWORD,
    ROUTER_PASSWORD,
    FakeDeco,
    HistoryStack,
    HttpReply,
    Series,
    Stack,
    monitoring_url,
    run_api,
)

# README「推移」のメトリクスと、/api/history の応答の項目。
_METRICS = {
    "internet_online": "deco_internet_online",
    "online_nodes": "deco_online_nodes",
    "online_clients": "deco_online_clients",
    "cpu_usage_ratio": "deco_cpu_usage_ratio",
    "memory_usage_ratio": "deco_memory_usage_ratio",
    "down_kbps": "deco_down_kbps",
    "up_kbps": "deco_up_kbps",
    "speedtest_down_kbps": "deco_speedtest_down_kbps",
    "speedtest_up_kbps": "deco_speedtest_up_kbps",
}
_RANGES = {
    "6h": timedelta(hours=6),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}
_POINTS = 360
_MIN_WINDOW_SECONDS = 300
_SCRAPE_LABELS = {"job": "deco", "instance": "192.168.1.10:8000"}
# Prometheus は時刻をミリ秒に丸めて評価するので、点は期間の端からこれだけはみ出しうる。
_TIME_PRECISION = timedelta(milliseconds=1)

type Samples = list[tuple[float, float]]


def _scrapes(
    value_of: Callable[[int], float], *, every: timedelta, span: timedelta
) -> Samples:
    """今から span と最大の点の間隔 (2 時間) より前から、少し先まで、every ごとに記録した sample (値は value_of(番号))。"""
    interval = every.total_seconds()
    now = time.time()
    first = now - (span + timedelta(hours=3)).total_seconds()
    count = int((now + 60 - first) // interval) + 1
    return [(first + index * interval, value_of(index)) for index in range(count)]


def _constant(value: float) -> Callable[[int], float]:
    return lambda _: value


def _average_until(samples: Samples, *, at: float, window: float) -> float | None:
    """at までの window 秒 ((at - window, at]) の sample の平均。sample が無ければ None。"""
    times = [t for t, _ in samples]
    lo = bisect.bisect_right(times, at - window)
    hi = bisect.bisect_right(times, at)
    values = [value for _, value in samples[lo:hi]]
    return sum(values) / len(values) if values else None


def _history(api_stack: HistoryStack, *, query: str = "") -> dict[str, Any]:
    response = api_stack.api.get(f"/api/history{query}")
    assert response.status_code == 200, response.text
    return response.json()


def _time(point: dict[str, Any]) -> float:
    return datetime.fromisoformat(point["time"]).timestamp()


def _window(history: dict[str, Any]) -> float:
    return max(history["step_seconds"], _MIN_WINDOW_SECONDS)


def _assert_evenly_covers(
    history: dict[str, Any], *, points: Sequence[dict[str, Any]]
) -> None:
    """期間の全体に、点が 360 点前後、step_seconds の間隔で途切れずに並ぶこと。"""
    start = datetime.fromisoformat(history["start"])
    end = datetime.fromisoformat(history["end"])
    assert abs(len(points) - _POINTS) <= 1
    assert start - _TIME_PRECISION <= datetime.fromisoformat(points[0]["time"])
    assert datetime.fromisoformat(points[-1]["time"]) <= end + _TIME_PRECISION
    for before, after in itertools.pairwise(points):
        assert _time(after) - _time(before) == pytest.approx(
            history["step_seconds"], abs=1e-3
        )


def test_history_without_prometheus_url_is_404(stack: Stack) -> None:
    stack.reset()

    response = stack.api.get("/api/history")

    assert response.status_code == 404


@pytest.mark.parametrize("span", _RANGES)
def test_history_point_is_average_until_its_time(
    *, history_stack: HistoryStack, span: str
) -> None:
    """今から range だけ遡った期間の各点は、その時刻までの点の間隔 (5 分未満なら 5 分) の sample の平均。"""
    history_stack.prometheus.reset()
    # 毎分増える値にし、平均を取る区間の長さや位置が違えば値も違うようにする。
    samples = _scrapes(float, every=timedelta(minutes=1), span=_RANGES[span])
    history_stack.prometheus.series = {
        _METRICS["down_kbps"]: [Series(_SCRAPE_LABELS, samples)]
    }

    requested = datetime.now().astimezone()
    history = _history(history_stack, query=f"?range={span}")
    responded = datetime.now().astimezone()

    start = datetime.fromisoformat(history["start"])
    end = datetime.fromisoformat(history["end"])
    step = timedelta(seconds=history["step_seconds"])
    assert requested - step < end <= responded
    assert end.timestamp() % history["step_seconds"] == 0
    assert end - start == _RANGES[span]
    points = history["down_kbps"]
    _assert_evenly_covers(history, points=points)
    for point in points:
        expected = _average_until(samples, at=_time(point), window=_window(history))
        assert point["value"] == pytest.approx(expected)


@pytest.mark.parametrize("span", _RANGES)
def test_history_has_no_gap_when_scraped_every_5_minutes(
    *, history_stack: HistoryStack, span: str
) -> None:
    history_stack.prometheus.reset()
    samples = _scrapes(_constant(20.0), every=timedelta(minutes=5), span=_RANGES[span])
    history_stack.prometheus.series = {
        name: [Series(_SCRAPE_LABELS, samples)] for name in _METRICS.values()
    }

    history = _history(history_stack, query=f"?range={span}")

    for field in _METRICS:
        _assert_evenly_covers(history, points=history[field])


def test_history_range_defaults_to_24h(history_stack: HistoryStack) -> None:
    history_stack.prometheus.reset()

    history = _history(history_stack)

    end = datetime.fromisoformat(history["end"])
    assert end - datetime.fromisoformat(history["start"]) == _RANGES["24h"]


def test_history_reads_each_metric_by_name(history_stack: HistoryStack) -> None:
    """各項目は README のメトリクス名の記録から読み、job・instance のラベルによらない。"""
    history_stack.prometheus.reset()
    values = {field: float(index) for index, field in enumerate(_METRICS)}
    history_stack.prometheus.series = {
        name: [
            Series(
                {"job": f"job-{field}", "instance": field},
                _scrapes(
                    _constant(values[field]),
                    every=timedelta(minutes=1),
                    span=_RANGES["6h"],
                ),
            )
        ]
        for field, name in _METRICS.items()
    }

    history = _history(history_stack, query="?range=6h")

    for field, value in values.items():
        assert history[field]
        assert {point["value"] for point in history[field]} == {value}


def test_history_merges_series_of_same_metric_into_larger(
    history_stack: HistoryStack,
) -> None:
    """同じメトリクスを job やラベルを変えて記録した系列は、同じ時刻の大きい方の値で 1 本にまとめる。"""
    history_stack.prometheus.reset()
    samples = _scrapes(_constant(20.0), every=timedelta(minutes=1), span=_RANGES["6h"])
    history_stack.prometheus.series = {
        _METRICS["cpu_usage_ratio"]: [
            Series({"job": "old"}, samples),
            Series({"job": "new"}, [(t, 25.0) for t, _ in samples]),
        ]
    }

    history = _history(history_stack, query="?range=6h")

    assert history["cpu_usage_ratio"]
    assert {point["value"] for point in history["cpu_usage_ratio"]} == {25.0}


def test_history_leaves_out_times_without_records(history_stack: HistoryStack) -> None:
    """記録の無い時刻と値が NaN の時刻は点を含まず、記録が再開すれば点も再開する。記録の無いメトリクスは空。"""
    history_stack.prometheus.reset()
    samples = _scrapes(_constant(20.0), every=timedelta(minutes=1), span=_RANGES["6h"])
    now = time.time()
    hour = timedelta(hours=1).total_seconds()
    gap = (now - 4 * hour, now - 2 * hour)
    recorded = [(t, v) for t, v in samples if not gap[0] <= t <= gap[1]]
    history_stack.prometheus.series = {
        # 4 時間前から 2 時間前まで記録が途切れた。
        _METRICS["down_kbps"]: [Series(_SCRAPE_LABELS, recorded)],
        # 記録した値がすべて NaN。
        _METRICS["online_clients"]: [
            Series(_SCRAPE_LABELS, [(t, float("nan")) for t, _ in samples])
        ],
    }

    history = _history(history_stack, query="?range=6h")

    down = history["down_kbps"]
    window = _window(history)
    assert any(_time(point) < gap[0] for point in down)
    assert any(_time(point) > gap[1] for point in down)
    for point in down:
        assert _average_until(recorded, at=_time(point), window=window) is not None
    assert not any(gap[0] + window < _time(point) < gap[1] for point in down)
    assert history["online_clients"] == []
    assert history["cpu_usage_ratio"] == []


def test_history_rejects_unknown_range(history_stack: HistoryStack) -> None:
    history_stack.prometheus.reset()

    response = history_stack.api.get("/api/history?range=1y")

    assert response.status_code == 422


def test_unreachable_prometheus_is_504(tmp_path: Path) -> None:
    # bind したまま listen しない port への接続は、拒否されるか (Linux)、応答が無く TIMEOUT で打ち切られる (macOS)。
    with (
        socket.socket() as closed,
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
    ):
        closed.bind(("127.0.0.1", 0))
        host, port = closed.getsockname()
        env = {"PROMETHEUS_URL": monitoring_url(f"{host}:{port}"), "TIMEOUT": "1"}
        with run_api(
            deco_host=router.url, tmp=app, log_path=tmp_path / "uvicorn.log", env=env
        ) as api:
            response = api.get("/api/history")

    assert response.status_code == 504
    assert MONITORING_PASSWORD not in response.text


# Prometheus の前の reverse proxy が、要求の path (PROMETHEUS_URL の認証情報を含む) を書いた本文。
_PATH_ECHO = f"/{MONITORING_PASSWORD}/api/v1/query_range".encode()


@pytest.mark.parametrize(
    "reply",
    [
        HttpReply(500, "text/plain", b"Cannot GET " + _PATH_ECHO),
        HttpReply.json(
            {
                "status": "error",
                "errorType": "timeout",
                "error": f"query timed out: {_PATH_ECHO.decode()}",
            },
            status=503,
        ),
        HttpReply(200, "text/html", b"<a href='/login?rd=" + _PATH_ECHO + b"'>"),
        HttpReply.json(
            {"status": "success", "data": {"resultType": "vector", "result": []}}
        ),
    ],
    ids=["server-error", "query-error", "not-json", "not-matrix"],
)
def test_prometheus_failure_is_502(
    *, history_stack: HistoryStack, reply: HttpReply
) -> None:
    history_stack.prometheus.reset()
    history_stack.prometheus.reply = reply

    response = history_stack.api.get("/api/history")

    assert response.status_code == 502
    assert MONITORING_PASSWORD not in response.text


@pytest.mark.parametrize(
    "sample",
    [[1_700_000_000, "not a number"], [1e20, "1"]],
    ids=["non-numeric-value", "timestamp-out-of-range"],
)
def test_malformed_sample_from_prometheus_is_502(
    *, history_stack: HistoryStack, sample: list[object]
) -> None:
    """ほかは正しい応答の 1 つの sample だけが解釈できなくても、推移を返さず 502 にする。"""
    history_stack.prometheus.reset()
    history_stack.prometheus.series = {
        _METRICS["down_kbps"]: [
            Series(
                _SCRAPE_LABELS,
                _scrapes(
                    _constant(20.0), every=timedelta(minutes=1), span=_RANGES["6h"]
                ),
            )
        ]
    }
    _history(history_stack, query="?range=6h")
    body = copy.deepcopy(history_stack.prometheus.last_body)
    assert body is not None
    body["data"]["result"][0]["values"][-1] = sample
    history_stack.prometheus.reply = HttpReply.json(body)

    response = history_stack.api.get("/api/history?range=6h")

    assert response.status_code == 502
    assert MONITORING_PASSWORD not in response.text
