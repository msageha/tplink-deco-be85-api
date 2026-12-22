"""
LOKI_URL: Deco のシステムログを、LOG_SHIPPING_INTERVAL ごとに Loki へ送る (README「ログ」)。

Deco は直近のログを古い順に持つ。各行は Deco のタイムゾーンの秒の時刻に、その秒の中での順番をナノ秒として
足した時刻で、重要度を level のラベルにして送る。送れなかった行は次の回に送り、同じ行を 2 度記録させない。
"""

import math
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest

from tests.fake_tmp import FakeTmp
from tests.harness import (
    MONITORING_PASSWORD,
    ROUTER_PASSWORD,
    FakeDeco,
    FakeLoki,
    HttpReply,
    LokiLine,
    monitoring_url,
    run_api,
)

_LOG = "admin/log_export?form=feedback_log"
_TIME_SETTINGS = "admin/device?form=timesetting"
_DECO_TZ = timezone(timedelta(hours=9))
_START = datetime(2026, 12, 3, 23, 59, 58, tzinfo=_DECO_TZ)
_NS = 1_000_000_000


@dataclass
class _RouterLog:
    """fake の Deco が持つログ。build のときの行を、古い順のページに分けて返す。"""

    lines: list[str] = field(default_factory=list)
    _snapshot: list[str] = field(default_factory=list)

    def build(self, _: object) -> dict[str, Any]:
        self._snapshot = list(self.lines)
        return {"error_code": 0}

    def read(self, params: dict[str, int]) -> dict[str, Any]:
        index, limit = params["index"], params["limit"]
        page = self._snapshot[index * limit : (index + 1) * limit]
        return {
            "error_code": 0,
            "result": {
                "totalNum": math.ceil(len(self._snapshot) / limit),
                "currentIndex": index,
                "logList": [{"content": line} for line in page],
            },
        }


def _line(
    at: datetime, *, level: str = "err", message: str = "send ioctl failed"
) -> str:
    # Deco は ctime と同じ形 (1 桁の日は空白で埋める) で時刻を書く。
    return f"{at.ctime()} daemon.{level} nrd[2958]: {message}"


def _ns(at: datetime, *, position: int) -> int:
    return int(at.timestamp()) * _NS + position


def _wait_until(condition: Callable[[], bool]) -> None:
    deadline = time.monotonic() + 15
    while not condition():
        if time.monotonic() > deadline:
            pytest.fail("condition was not met in time")
        time.sleep(0.05)


@dataclass(frozen=True)
class _ShippingStack:
    router: FakeDeco
    log: _RouterLog
    loki: FakeLoki
    log_path: Path


@contextmanager
def _shipping(
    tmp_path: Path, *, lines: list[str], deco_timezone: object = "540"
) -> Generator[_ShippingStack]:
    log = _RouterLog(lines=list(lines))
    log_path = tmp_path / "uvicorn.log"
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
        FakeLoki.serve() as loki,
    ):
        router.respond_result(_TIME_SETTINGS, result={"timezone": deco_timezone})
        router.respond(_LOG, envelope=log.build, operation="build")
        router.respond(_LOG, envelope=log.read)
        env = {
            "LOKI_URL": monitoring_url(loki.url.removeprefix("http://")),
            "LOG_SHIPPING_INTERVAL": "1",
        }
        with run_api(deco_host=router.url, tmp=app, log_path=log_path, env=env):
            yield _ShippingStack(router, log, loki, log_path)


def _lines_of(loki: FakeLoki) -> list[str]:
    return [line.line for line in loki.lines]


def test_logs_are_shipped_with_deco_time_and_level(tmp_path: Path) -> None:
    """各行は Deco のタイムゾーンの時刻 + 秒の中での順番 (ナノ秒) で、重要度を level のラベルにして届く。"""
    later = _START + timedelta(seconds=1)
    lines = [
        _line(_START, level="err"),
        _line(_START, level="err"),
        "continued message without a header",
        _line(later, level="info", message="dhcp lease"),
    ]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))

        assert stack.loki.lines == [
            LokiLine(
                {"service_name": "deco", "level": "err"},
                _ns(_START, position=0),
                lines[0],
            ),
            LokiLine(
                {"service_name": "deco", "level": "err"},
                _ns(_START, position=1),
                lines[1],
            ),
            LokiLine(
                {"service_name": "deco", "level": "unknown"},
                _ns(_START, position=2),
                lines[2],
            ),
            LokiLine(
                {"service_name": "deco", "level": "info"},
                _ns(later, position=0),
                lines[3],
            ),
        ]


def test_new_logs_are_shipped_once_across_many_pages(tmp_path: Path) -> None:
    """何ページ分のログも、後から増えた行 (送った行と同じ秒の行を含む) も、それぞれ 1 度だけ記録される。"""
    # 同じ秒に 7 行ずつ並べ、ページの境目が秒の途中に来るようにする。
    lines = [
        _line(_START + timedelta(seconds=n // 7), message=f"line {n}")
        for n in range(2500)
    ]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        last = _START + timedelta(seconds=(len(lines) - 1) // 7)
        added = [
            _line(last, message="same second as the last shipped line"),
            _line(last + timedelta(seconds=1), message="next second"),
        ]
        stack.log.lines += added
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + len(added))
        # 増えた行を送った後の回 (LOG_SHIPPING_INTERVAL の 2 回分) も待ち、送り直しで行が増えないことを確かめる。
        time.sleep(2.5)

        assert _lines_of(stack.loki) == lines + added
        assert stack.loki.lines[-2].time_ns == _ns(
            last, position=(len(lines) - 1) % 7 + 1
        )


@pytest.mark.parametrize(
    "reply",
    [
        # Loki の前の reverse proxy が、要求の path (LOKI_URL の認証情報を含む) を書いて失敗を返す。
        HttpReply(
            502, "text/plain", f"bad gateway: /{MONITORING_PASSWORD}/loki".encode()
        ),
        # Loki が取り込みを止めている間の応答。
        HttpReply(260, "text/plain", b"ingestion blocked"),
    ],
    ids=["proxy-error", "ingestion-blocked"],
)
def test_logs_that_failed_to_ship_are_shipped_later(
    *, tmp_path: Path, reply: HttpReply
) -> None:
    """Loki が受け付けない間の行は、受け付けるようになってから届く。失敗のログに LOKI_URL の認証情報は出ない。"""
    lines = [_line(_START)]

    with _shipping(tmp_path, lines=lines) as stack:
        stack.loki.reply = reply
        stack.log.lines.append(_line(_START + timedelta(seconds=1)))
        _wait_until(
            lambda: "Failed to ship" in stack.log_path.read_text(encoding="utf-8")
        )
        stack.loki.reply = None
        _wait_until(lambda: len(stack.loki.lines) == len(stack.log.lines))

        assert _lines_of(stack.loki) == stack.log.lines
        assert MONITORING_PASSWORD not in stack.log_path.read_text(encoding="utf-8")


def test_new_line_is_shipped_after_older_lines_of_its_second_are_removed(
    tmp_path: Path,
) -> None:
    """送った秒の古い行が Deco から消えた後に同じ秒の行が増えても、増えた行が届く。"""
    lines = [_line(_START, message=name) for name in ("a", "b", "c")]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        added = _line(_START, message="d")
        stack.log.lines[:] = [*lines[1:], added]
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)
        # 古い行がさらに消え、前に送った行と同じ内容の行が増える。
        stack.log.lines[:] = [lines[2], added, added]
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 2)

        assert _lines_of(stack.loki) == [*lines, added, added]


def test_logs_are_shipped_after_deco_clock_goes_back(tmp_path: Path) -> None:
    """Deco のログが消されたり時計が戻ったりして、全部の行が送った行より古くなっても、その後の行が届く。"""
    lines = [_line(_START, message="before")]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        earlier = _line(
            _START - timedelta(hours=1), message="after the clock went back"
        )
        stack.log.lines[:] = [earlier]
        _wait_until(lambda: len(stack.loki.lines) == 2)

        assert set(_lines_of(stack.loki)) == {*lines, earlier}


def test_lines_written_after_clock_steps_back_are_shipped(tmp_path: Path) -> None:
    """Deco の時計が少し戻った後に書いた行は、送った行より古い時刻でも、その後の行と一緒に届く。"""
    later = _START + timedelta(seconds=10)
    lines = [_line(later, message="before the clock stepped back")]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        added = [
            _line(later - timedelta(seconds=1), message="after the clock stepped back"),
            _line(later, message="same second as the shipped line"),
            _line(later + timedelta(seconds=1), message="next second"),
        ]
        stack.log.lines += added
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + len(added))

        assert set(_lines_of(stack.loki)) == {*lines, *added}


def test_many_lines_after_clock_steps_back_are_shipped(tmp_path: Path) -> None:
    """時計が戻った後の行がページを跨ぐほど多くても、全部届く。"""
    later = _START + timedelta(seconds=10)
    lines = [_line(later, message="shipped")]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        back = later - timedelta(seconds=1)
        added = [_line(back, message=f"back {n}") for n in range(1000)]
        added += [_line(later, message="same"), _line(later + timedelta(seconds=1))]
        stack.log.lines += added
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + len(added))

        assert set(_lines_of(stack.loki)) == {*lines, *added}


def test_lines_around_a_removed_shipped_line_are_shipped(tmp_path: Path) -> None:
    """送った行が Deco から消えた後に残っている行は、送った行より古い時刻でも届く。"""
    lines = [_line(_START, message="shipped")]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        remaining = [
            _line(_START - timedelta(seconds=1), message="earlier clock"),
            _line(_START + timedelta(seconds=1), message="later"),
        ]
        stack.log.lines[:] = remaining
        _wait_until(lambda: len(stack.loki.lines) == 1 + len(remaining))

        assert set(_lines_of(stack.loki)) == {*lines, *remaining}


def test_same_line_written_again_after_clock_steps_back_is_kept(tmp_path: Path) -> None:
    """時計が戻って、送った行と同じ秒・同じ内容の行がまた書かれても、別の行として残る。"""
    lines = [_line(_START, message="a"), _line(_START + timedelta(seconds=1))]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        stack.log.lines.append(lines[0])
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)

        assert sorted(_lines_of(stack.loki)) == sorted([*lines, lines[0]])


def test_same_line_after_clock_steps_back_past_unread_pages_is_kept(
    tmp_path: Path,
) -> None:
    """時計が、新しいページだけを読む間に読まなくなった古いページの秒まで戻っても、同じ内容の行が別の行として残る。"""
    first = _line(_START, message="a")
    lines = [first] + [
        _line(_START + timedelta(seconds=1 + n), message=f"line {n}")
        for n in range(1500)
    ]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        # 増えた行の無い回を挟み、新しいページだけを読ませる。
        time.sleep(1.5)
        stack.log.lines.append(first)
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)

        assert sorted(_lines_of(stack.loki)) == sorted([*lines, first])


def test_line_added_while_an_older_line_is_removed_is_shipped(tmp_path: Path) -> None:
    """同じ行が続く後ろに 1 行増え、同時に前の行が 1 行消えても (行の数が変わらなくても)、増えた行が届く。"""
    repeated = _line(_START + timedelta(seconds=1))
    lines = [_line(_START, message="unique"), *[repeated] * 50]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        stack.log.lines[:] = [repeated] * 51
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)

        assert _lines_of(stack.loki) == [*lines, repeated]


_ABC = [_line(_START, message=name) for name in ("a", "b", "c")]


@pytest.mark.parametrize(
    ("lines", "remaining"),
    [
        # 同じ秒・同じ内容の行が、カーソルが持つ行の数より多く続く。
        ([_line(_START)] * 60, [_line(_START)] * 60),
        # 古い行が 1 行だけ消える。
        (_ABC, _ABC[1:]),
    ],
    ids=["many-identical-lines", "oldest-line-removed"],
)
def test_shipped_lines_are_not_shipped_again(
    *, tmp_path: Path, lines: list[str], remaining: list[str]
) -> None:
    """増えた行が無ければ、何度読んでも送った行を送り直さない。"""
    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        stack.log.lines[:] = remaining
        # LOG_SHIPPING_INTERVAL (1 秒) の 2 回分を待つ。
        time.sleep(2.5)

        assert len(stack.loki.lines) == len(lines)


def test_continued_lines_on_a_page_without_a_timestamp_are_shipped(
    tmp_path: Path,
) -> None:
    """時刻の無い行 (前の行の続き) だけのページに増えた行も、時刻を持つ行まで遡って時刻を決めて届く。"""
    lines = [
        _line(_START + timedelta(seconds=n), message=f"line {n}") for n in range(1000)
    ] + [f"continued {n}" for n in range(60)]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        stack.log.lines.append("continued again")
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)

        last = stack.loki.lines[-1]
        assert last.line == "continued again"
        assert last.labels["level"] == "unknown"
        assert last.time_ns == _ns(_START + timedelta(seconds=999), position=61)


def test_continued_line_after_its_timestamped_line_is_removed_is_shipped(
    tmp_path: Path,
) -> None:
    """時刻を持つ行が Deco から消えた後に、その続きの行が増えても、送った行の時刻を引き継いで届く。"""
    lines = [_line(_START, message="header"), "continued a"]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == len(lines))
        stack.log.lines[:] = ["continued a", "continued b"]
        _wait_until(lambda: len(stack.loki.lines) == len(lines) + 1)

        last = stack.loki.lines[-1]
        assert last.line == "continued b"
        assert last.time_ns == _ns(_START, position=2)


@pytest.mark.parametrize(
    "value",
    [None, "Tokyo", "1440", "9" * 30],
    ids=["null", "text", "out-of-range", "overflow"],
)
def test_logs_are_shipped_once_deco_returns_a_valid_timezone(
    *, tmp_path: Path, value: object
) -> None:
    """Deco のタイムゾーンを解釈できない間は送らずにログに残し、解釈できるようになれば送る。"""
    lines = [_line(_START)]

    with _shipping(tmp_path, lines=lines, deco_timezone=value) as stack:
        _wait_until(
            lambda: "Failed to ship" in stack.log_path.read_text(encoding="utf-8")
        )
        assert stack.loki.lines == []
        stack.router.respond_result(_TIME_SETTINGS, result={"timezone": "540"})
        _wait_until(lambda: len(stack.loki.lines) == 1)

        assert stack.loki.lines[0].time_ns == _ns(_START, position=0)


def test_logs_loki_rejected_are_not_shipped_again(tmp_path: Path) -> None:
    """Loki が 400 で拒んだ行 (古すぎる行など) は送り直さず、次の回はその後の行から送る。"""
    lines = [_line(_START)]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        stack.loki.reply = HttpReply(400, "text/plain", b"entry too far behind")
        rejected = _line(_START + timedelta(seconds=1), message="rejected")
        stack.log.lines.append(rejected)
        _wait_until(
            lambda: "rejected some" in stack.log_path.read_text(encoding="utf-8")
        )
        stack.loki.reply = None
        accepted = _line(_START + timedelta(seconds=2), message="accepted")
        stack.log.lines.append(accepted)
        _wait_until(lambda: len(stack.loki.lines) == 2)
        time.sleep(1.5)

        assert _lines_of(stack.loki) == [*lines, accepted]


def test_shipping_continues_after_router_reports_an_impossible_page_count(
    tmp_path: Path,
) -> None:
    """ルーターがあり得ないページ数を返しても読み続けずに失敗としてログに残し、次の回から送り続ける。"""
    lines = [_line(_START)]

    with _shipping(tmp_path, lines=lines) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        stack.router.respond_result(
            _LOG, result={"totalNum": 10**12, "currentIndex": 0, "logList": []}
        )
        _wait_until(
            lambda: "Failed to ship" in stack.log_path.read_text(encoding="utf-8")
        )
        stack.router.respond(_LOG, envelope=stack.log.read)
        added = _line(_START + timedelta(seconds=1))
        stack.log.lines.append(added)
        _wait_until(lambda: len(stack.loki.lines) == 2)

        assert _lines_of(stack.loki) == [*lines, added]


def test_failed_logins_are_retried_less_often(tmp_path: Path) -> None:
    """Deco へのログインに失敗すると、失敗の回数の上限を使い切らないよう、次に試すまでの間隔を延ばす。"""
    with _shipping(tmp_path, lines=[_line(_START)]) as stack:
        _wait_until(lambda: len(stack.loki.lines) == 1)
        stack.router.password = "changed-on-the-router"
        stack.router.expire_session()
        _wait_until(
            lambda: "Failed to log in" in stack.log_path.read_text(encoding="utf-8")
        )
        attempts = stack.router.arrivals.count("login?form=login")
        # LOG_SHIPPING_INTERVAL (1 秒) のままなら 3 回ほど試す間に、間隔を 2 秒・4 秒と延ばして 1 回までにする。
        time.sleep(3.5)

        assert stack.router.arrivals.count("login?form=login") - attempts <= 1


def test_logs_are_not_shipped_without_loki_url(tmp_path: Path) -> None:
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
        run_api(
            deco_host=router.url, tmp=app, log_path=tmp_path / "uvicorn.log"
        ) as api,
    ):
        assert api.get("/api/health").status_code == 200
        time.sleep(1.5)

        assert _LOG not in router.arrivals
