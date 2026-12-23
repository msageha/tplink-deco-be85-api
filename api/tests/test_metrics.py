"""
GET /api/metrics: ネットワークの今の状態を Prometheus の text format で返す (README「推移」)。

通信量はオンラインの端末の値 (kbps) で、端末ごとの系列は MAC アドレスと名前のラベルを持つ。
ルーターが値を返さなかったものと、スピードテストの測っていない値 (負の数) は sample を出さない。
Deco がエラーか不正な応答を返した問い合わせの値も出さず、deco_scrape_success が問い合わせごとの成否を示す。
"""

import re
from base64 import b64encode
from datetime import UTC, datetime
from typing import Any

import pytest
from hypothesis import example, given, strategies as st

from tests.harness import Stack

_DEVICE_LIST = "admin/device?form=device_list"
_CLIENT_LIST = "admin/client?form=client_list"
_PERFORMANCE = "admin/network?form=performance"
_INTERNET = "admin/network?form=internet"
_SPEEDTEST = "admin/device?form=speedtest"

_SAMPLE_RE = re.compile(r"(?P<name>\w+)(?:\{(?P<labels>.*)\})? (?P<value>\S+)")
_LABEL_RE = re.compile(r'(?P<name>\w+)="(?P<value>(?:[^"\\]|\\.)*)"(?:,|$)')
_UNESCAPES = {"\\\\": "\\", '\\"': '"', "\\n": "\n"}

type Samples = dict[tuple[str, frozenset[tuple[str, str]]], float]


def _unescape(value: str) -> str:
    return re.sub(r"\\.", lambda m: _UNESCAPES[m.group()], value)


def _labels(text: str | None) -> frozenset[tuple[str, str]]:
    if text is None:
        return frozenset()
    matches = list(_LABEL_RE.finditer(text))
    assert "".join(m.group() for m in matches) == text
    return frozenset((m["name"], _unescape(m["value"])) for m in matches)


def _samples(text: str) -> Samples:
    """
    text format (https://prometheus.io/docs/instrumenting/exposition_formats/#text-based-format) の sample。

    各行は改行で終わり、各 sample の前にはその名前の gauge の TYPE 行がある。同じ名前とラベルの sample は 1 つ。
    """
    assert text == "" or text.endswith("\n")
    gauges: set[str] = set()
    samples: Samples = {}
    # text format の行の区切りは LF だけで、ラベルの値はほかの改行文字 (CR・U+2028 など) を含みうる。
    # text は空か LF で終わるので、最後の要素 (空) を除く。
    for line in text.split("\n")[:-1]:
        if line.startswith("# TYPE "):
            name, kind = line.removeprefix("# TYPE ").split(" ")
            assert kind == "gauge"
            gauges.add(name)
            continue
        if line.startswith("#"):
            continue
        match = _SAMPLE_RE.fullmatch(line)
        assert match is not None, line
        key = (match["name"], _labels(match["labels"]))
        assert match["name"] in gauges
        assert key not in samples
        samples[key] = float(match["value"])
    return samples


def _plain(samples: Samples) -> dict[str, float]:
    """ラベルの無い sample (名前 → 値)。"""
    return {name: value for (name, labels), value in samples.items() if not labels}


def _per_client(samples: Samples, *, name: str) -> dict[tuple[str, str], float]:
    """端末ごとの sample ((MAC アドレス, 名前) → 値)。"""
    result: dict[tuple[str, str], float] = {}
    for (sample_name, labels), value in samples.items():
        if sample_name == name:
            assert {label for label, _ in labels} == {"mac", "name"}
            label = dict(labels)
            result[label["mac"], label["name"]] = value
    return result


def _respond(stack: Stack, *, results: dict[str, Any]) -> None:
    """/api/metrics が読むルーターの応答を登録する。results に無いものは空の result にする。"""
    for path in (_DEVICE_LIST, _CLIENT_LIST, _PERFORMANCE, _INTERNET, _SPEEDTEST):
        stack.router.respond_result(path, result=results.get(path, {}))


_speed = st.none() | st.integers(min_value=0, max_value=10**7)
_client = st.fixed_dictionaries(
    {
        "mac": st.none()
        | st.from_regex(r"[0-9A-F]{2}(-[0-9A-F]{2}){5}", fullmatch=True),
        "name": st.none() | st.text(st.characters(exclude_categories=["Cs"])),
        "online": st.none() | st.booleans(),
        "down_speed": _speed,
        "up_speed": _speed,
    }
)
_node = st.fixed_dictionaries(
    {"group_status": st.none() | st.sampled_from(["connected", "disconnected"])}
)
_inet_status = st.none() | st.sampled_from(["online", "offline"])
_ratio = st.none() | st.floats(min_value=0, max_value=1)
# 測っていない値はルーターが負の数で返す。
_measured = st.none() | st.integers(min_value=-1, max_value=10**7)


def _router_client(client: dict[str, Any]) -> dict[str, Any]:
    """ルーターの client_list の項目。ルーターは名前を base64 で返す。"""
    name = client["name"]
    encoded = None if name is None else b64encode(name.encode()).decode()
    return {**client, "name": encoded}


@given(
    nodes=st.lists(_node, max_size=4),
    clients=st.lists(
        _client,
        max_size=6,
        unique_by=lambda c: c["mac"] if c["mac"] is not None else object(),
    ),
    cpu=_ratio,
    memory=_ratio,
    ipv4=_inet_status,
    ipv6=_inet_status,
    ever_tested=st.none() | st.booleans(),
    speedtest_down=_measured,
    speedtest_up=_measured,
    # datetime で扱えない大きさの時刻も、ルーターが返したまま出す。
    tested_at=st.none() | st.integers(min_value=0, max_value=10**20),
)
@example(
    nodes=[],
    clients=[
        {
            "mac": "AA-BB-CC-DD-EE-FF",
            "name": 'a\\b"c\nd',
            "online": True,
            "down_speed": 1,
            "up_speed": 2,
        }
    ],
    cpu=None,
    memory=None,
    ipv4=None,
    ipv6="online",
    ever_tested=True,
    speedtest_down=-1,
    speedtest_up=0,
    tested_at=None,
).via("ラベルの escape が要る名前と、片方だけ測った値")
def test_metrics_report_router_state(  # noqa: PLR0913 - Hypothesis が引数ごとに値を渡す
    *,
    stack: Stack,
    nodes: list[dict[str, Any]],
    clients: list[dict[str, Any]],
    cpu: float | None,
    memory: float | None,
    ipv4: str | None,
    ipv6: str | None,
    ever_tested: bool | None,
    speedtest_down: int | None,
    speedtest_up: int | None,
    tested_at: int | None,
) -> None:
    stack.reset()
    _respond(
        stack,
        results={
            _DEVICE_LIST: {"device_list": nodes},
            _CLIENT_LIST: {"client_list": [_router_client(c) for c in clients]},
            _PERFORMANCE: {"cpu_usage": cpu, "mem_usage": memory},
            _INTERNET: {
                "ipv4": {"inet_status": ipv4},
                "ipv6": {"inet_status": ipv6},
            },
            _SPEEDTEST: {
                "ever_tested": ever_tested,
                "down_speed": speedtest_down,
                "up_speed": speedtest_up,
                "last_speed_test_time": tested_at,
            },
        },
    )

    response = stack.api.get("/api/metrics")

    assert response.status_code == 200
    assert response.headers["Content-Type"].startswith("text/plain; version=0.0.4")
    samples = _samples(response.text)
    online = [c for c in clients if c["online"] is True]
    expected: dict[str, float] = {
        "deco_online_nodes": sum(1 for n in nodes if n["group_status"] == "connected"),
        "deco_online_clients": len(online),
    }
    # 合計は、値を返さなかった端末があれば分からないので出さない。
    for metric, field in [
        ("deco_down_kbps", "down_speed"),
        ("deco_up_kbps", "up_speed"),
    ]:
        if all(c[field] is not None for c in online):
            expected[metric] = sum(c[field] for c in online)
    internet = None if ipv4 is ipv6 is None else float("online" in {ipv4, ipv6})
    optional = {
        "deco_internet_online": internet,
        "deco_cpu_usage_ratio": cpu,
        "deco_memory_usage_ratio": memory,
    }
    expected |= {name: value for name, value in optional.items() if value is not None}
    if ever_tested is True:
        if speedtest_down is not None and speedtest_down >= 0:
            expected["deco_speedtest_down_kbps"] = speedtest_down
        if speedtest_up is not None and speedtest_up >= 0:
            expected["deco_speedtest_up_kbps"] = speedtest_up
        if tested_at is not None:
            expected["deco_speedtest_timestamp_seconds"] = tested_at
    assert _plain(samples) == pytest.approx(expected)
    for metric, field in [
        ("deco_client_down_kbps", "down_speed"),
        ("deco_client_up_kbps", "up_speed"),
    ]:
        assert _per_client(samples, name=metric) == {
            (c["mac"], c["name"] or ""): c[field]
            for c in online
            if c["mac"] is not None and c[field] is not None
        }


def test_metrics_speedtest_time_matches_speedtest_endpoint(stack: Stack) -> None:
    """スピードテストの時刻は、/api/device/speedtest の last_speed_test_time と同じ UNIX 時刻。"""
    stack.reset()
    tested_at = int(datetime(2026, 11, 25, 6, 32, 47, tzinfo=UTC).timestamp())
    _respond(
        stack,
        results={
            _SPEEDTEST: {
                "ever_tested": True,
                "down_speed": 883051,
                "up_speed": 222923,
                "last_speed_test_time": tested_at,
            }
        },
    )

    samples = _plain(_samples(stack.api.get("/api/metrics").text))

    assert samples["deco_speedtest_timestamp_seconds"] == tested_at
    assert samples["deco_speedtest_down_kbps"] == 883051


_SOURCES = {
    _DEVICE_LIST: "device_list",
    _CLIENT_LIST: "client_list",
    _PERFORMANCE: "performance",
    _INTERNET: "internet",
    _SPEEDTEST: "speedtest",
}
_ONLINE_CLIENT = {
    "mac": "AA-BB-CC-DD-EE-FF",
    "name": "phone",
    "online": True,
    "down_speed": 3,
    "up_speed": 4,
}
# 各問い合わせが読めたときに出るラベルの無い sample。
_PLAIN_BY_SOURCE = {
    _DEVICE_LIST: {"deco_online_nodes"},
    _CLIENT_LIST: {"deco_online_clients", "deco_down_kbps", "deco_up_kbps"},
    _PERFORMANCE: {"deco_cpu_usage_ratio", "deco_memory_usage_ratio"},
    _INTERNET: {"deco_internet_online"},
    _SPEEDTEST: {"deco_speedtest_down_kbps", "deco_speedtest_timestamp_seconds"},
}


@pytest.mark.parametrize(
    ("path", "envelope"),
    [
        (_DEVICE_LIST, {"error_code": 0, "result": {"device_list": "not a list"}}),
        (_CLIENT_LIST, {"error_code": -1}),
        (_PERFORMANCE, {"error_code": 0, "result": {"cpu_usage": "busy"}}),
        (_INTERNET, {"error_code": 0, "result": {"ipv4": "not an object"}}),
        (_INTERNET, {"error_code": 0, "result": {"ipv4": {"inet_status": 1}}}),
        (_SPEEDTEST, {"error_code": -1}),
    ],
    ids=[
        "device-list",
        "client-list-error-code",
        "performance",
        "internet",
        "internet-status-not-string",
        "speedtest-error-code",
    ],
)
def test_failed_query_drops_only_its_metrics(
    *, stack: Stack, path: str, envelope: dict[str, Any]
) -> None:
    """Deco が一部の問い合わせにエラーか不正な応答を返しても、ほかの問い合わせの値は返す。"""
    stack.reset()
    _respond(
        stack,
        results={
            _DEVICE_LIST: {"device_list": [{"group_status": "connected"}]},
            _CLIENT_LIST: {"client_list": [_router_client(_ONLINE_CLIENT)]},
            _PERFORMANCE: {"cpu_usage": 0.5, "mem_usage": 0.25},
            _INTERNET: {"ipv4": {"inet_status": "online"}},
            _SPEEDTEST: {
                "ever_tested": True,
                "down_speed": 1000,
                "up_speed": -1,
                "last_speed_test_time": 1,
            },
        },
    )
    stack.router.respond(path, envelope=envelope)

    response = stack.api.get("/api/metrics")

    assert response.status_code == 200
    samples = _samples(response.text)
    assert set(_plain(samples)) == set().union(
        *(names for source, names in _PLAIN_BY_SOURCE.items() if source != path)
    )
    assert {
        dict(labels)["source"]: value
        for (name, labels), value in samples.items()
        if name == "deco_scrape_success"
    } == {source: float(p != path) for p, source in _SOURCES.items()}
    client = ("AA-BB-CC-DD-EE-FF", "phone")
    for metric, value in [("deco_client_down_kbps", 3), ("deco_client_up_kbps", 4)]:
        expected = {} if path == _CLIENT_LIST else {client: value}
        assert _per_client(samples, name=metric) == expected
