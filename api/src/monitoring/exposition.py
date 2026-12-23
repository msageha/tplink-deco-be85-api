"""/api/metrics が返す Prometheus のメトリクスの定義と、text format への変換。"""

from collections.abc import Mapping, Sequence
from typing import NamedTuple

# Prometheus の text format (0.0.4)。
CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"


class ClientTraffic(NamedTuple):
    """オンラインの端末 1 台の今の通信量 (Deco が報告する値、kbps)。"""

    mac: str
    name: str
    down_kbps: int | None
    up_kbps: int | None


class NetworkStatus(NamedTuple):
    """
    /api/metrics に出す、ネットワークの今の状態。

    値が無いものは None で、そのメトリクスは sample を出さない。名前は Gauge.field と History のフィールドで共通。
    sources は Deco に問い合わせた情報の名前 → 読めたか。
    """

    internet_online: bool | None
    online_nodes: int | None
    online_clients: int | None
    cpu_usage_ratio: float | None
    memory_usage_ratio: float | None
    down_kbps: int | None
    up_kbps: int | None
    speedtest_down_kbps: int | None
    speedtest_up_kbps: int | None
    speedtest_timestamp: int | None
    clients: Sequence[ClientTraffic]
    sources: Mapping[str, bool]


class Gauge(NamedTuple):
    """メトリクスの名前と説明。field は値を持つフィールドの名前で、GAUGES の項目は NetworkStatus と History で共通。"""

    field: str
    name: str
    description: str


GAUGES = (
    Gauge(
        "internet_online",
        "deco_internet_online",
        "インターネットにつながっているか (1 = つながっている、0 = つながっていない)",
    ),
    Gauge("online_nodes", "deco_online_nodes", "オンラインの Deco の台数"),
    Gauge("online_clients", "deco_online_clients", "オンラインの端末の台数"),
    Gauge("cpu_usage_ratio", "deco_cpu_usage_ratio", "Deco の CPU 使用率 (0〜1)"),
    Gauge(
        "memory_usage_ratio", "deco_memory_usage_ratio", "Deco のメモリ使用率 (0〜1)"
    ),
    Gauge(
        "down_kbps",
        "deco_down_kbps",
        "オンラインの端末の下りの通信量の合計 (kbps)。端末どうしの LAN 内の通信も含む",
    ),
    Gauge(
        "up_kbps",
        "deco_up_kbps",
        "オンラインの端末の上りの通信量の合計 (kbps)。端末どうしの LAN 内の通信も含む",
    ),
    Gauge(
        "speedtest_down_kbps",
        "deco_speedtest_down_kbps",
        "直近のスピードテストで測った回線の下りの速度 (kbps)",
    ),
    Gauge(
        "speedtest_up_kbps",
        "deco_speedtest_up_kbps",
        "直近のスピードテストで測った回線の上りの速度 (kbps)",
    ),
)
_SPEEDTEST_TIME = Gauge(
    "speedtest_timestamp",
    "deco_speedtest_timestamp_seconds",
    "直近のスピードテストを測った時刻 (UNIX 時刻、秒)",
)
_SCRAPE_SUCCESS = Gauge(
    "sources",
    "deco_scrape_success",
    "Deco からその情報を読めたか (1 = 読めた、0 = Deco がエラーか不正な応答を返した)",
)
_CLIENT_DOWN = Gauge(
    "down_kbps",
    "deco_client_down_kbps",
    "オンラインの端末ごとの今の下りの通信量 (kbps)",
)
_CLIENT_UP = Gauge(
    "up_kbps", "deco_client_up_kbps", "オンラインの端末ごとの今の上りの通信量 (kbps)"
)


def _label_value(value: str) -> str:
    """text format のラベルの値の escape (バックスラッシュ・二重引用符・改行)。"""
    return value.replace("\\", r"\\").replace('"', r"\"").replace("\n", r"\n")


def _family(gauge: Gauge, *, samples: str) -> str:
    return (
        f"# HELP {gauge.name} {gauge.description}\n# TYPE {gauge.name} gauge\n{samples}"
    )


def render(status: NetworkStatus) -> str:
    """status を text format にする。値が None のメトリクスは sample を出さない。"""
    blocks: list[str] = []
    for gauge in (*GAUGES, _SPEEDTEST_TIME):
        match getattr(status, gauge.field):
            case None:
                sample = ""
            case bool() as flag:
                sample = f"{gauge.name} {int(flag)}\n"
            case value:
                sample = f"{gauge.name} {value!r}\n"
        blocks.append(_family(gauge, samples=sample))
    for gauge in (_CLIENT_DOWN, _CLIENT_UP):
        samples = ""
        for client in status.clients:
            value = getattr(client, gauge.field)
            if value is not None:
                labels = f'mac="{_label_value(client.mac)}",name="{_label_value(client.name)}"'
                samples += f"{gauge.name}{{{labels}}} {value}\n"
        blocks.append(_family(gauge, samples=samples))
    samples = "".join(
        f'{_SCRAPE_SUCCESS.name}{{source="{_label_value(source)}"}} {int(ok)}\n'
        for source, ok in status.sources.items()
    )
    blocks.append(_family(_SCRAPE_SUCCESS, samples=samples))
    return "".join(blocks)
