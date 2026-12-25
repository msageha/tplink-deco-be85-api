"""
Deco のシステムログから、まだ Loki へ送っていない行を読む。

Deco は直近のログだけを古い順に持ち、古い行から消していく。
各行は `Wed Dec 23 00:59:09 2026 daemon.err nrd[2958]: <本文>` の形で、時刻は Deco のタイムゾーンの
秒単位の時刻。Deco の時計は戻りうるので、送ったかどうかは時刻ではなく Deco が持つ順で決める。
Loki は同じラベルの同じ時刻・同じ行を 1 つにまとめるので、各行には「秒の時刻 + その秒の中での順番 (ナノ秒)」を
時刻として付け、同じ行を送り直しても Loki に重複が残らないようにする。
"""

import re
from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from typing import Any, NamedTuple

from deco import DecoClient, DecoError

# get_log_types の ALL。全重要度の行を送る。
_ALL_LEVELS = 8
# 1 回に読む行数。最新のページから、送った行に届くまで古いページへ遡る。
_PAGE_SIZE = 1000
# ルーターが返すページ数の上限。Deco が持つ直近のログはこれよりずっと少ないページに収まるので、超えるのは不正な応答。
# 読む間は client の lock を持つので、際限なく読まない。
_MAX_PAGES = 100
# 送った行がスナップショットに無いときに、作り直させる回数の上限。Deco は、成功の応答を返しながら古い方の一部の行だけの
# スナップショットを作ることがあり、応答からは区別できない。作り直しても無ければ、送った行は Deco から消えたとみなす。
_MAX_REBUILDS = 4
# Loki の時刻 (UNIX 時刻のナノ秒、int64) で表せる年の上限。これ以降の時刻は時刻として読まない。
_MAX_YEAR = 2261
_LINE_RE = re.compile(
    r"(?P<time>\w{3} \w{3} +\d{1,2} \d{2}:\d{2}:\d{2} \d{4}) "
    r"\w+\.(?P<level>\w+) "
)
_TIME_FORMAT = "%a %b %d %H:%M:%S %Y"
# カーソルに持つ、最後に送った行の数の下限。送った位置は、この並びと一致する位置から決める。
_TAIL_LINES = 50
# 秒ごとの順番の最大を覚えておく期間 (最も新しい秒から)。これより前の秒に時計が戻って同じ行が書かれると、
# 前に付けた順番と重なりうる。
_POSITION_RETENTION = timedelta(days=1)


class LogEntry(NamedTuple):
    """Loki へ送る 1 行。"""

    # 秒の時刻に、その秒の中での順番をナノ秒として足した UNIX 時刻 (ナノ秒)。
    time_ns: int
    # syslog の重要度 (err・warn・info など)。時刻と重要度を読み取れない行は "unknown"。
    level: str
    line: str


class LogCursor(NamedTuple):
    """送った行の最後の位置。"""

    # 送った時点で Deco が持っていた行の数。
    total: int
    # そのときの最後の行の秒と順番。その後ろに増えた、時刻の無い行 (前の行の続き) の時刻に使う。
    last: tuple[datetime, int]
    # そのときの最後の行の並び (Deco が持つ順)。次の回はこの並びの後ろを送る。
    tail: tuple[str, ...]
    # 秒ごとの、付けた順番の最大。Deco の時計が戻って同じ秒の行が増えても、前に付けた順番と重ねない。
    positions: dict[datetime, int]


class _ParsedLine(NamedTuple):
    second: datetime
    position: int
    level: str
    line: str


def _offset(time_settings: dict[str, Any]) -> timezone:
    """
    Deco のタイムゾーン (`admin/device?form=timesetting` の timezone。UTC からの分) を返す。

    Raises:
        DecoError: timezone が分の整数でない。
    """
    try:
        return timezone(timedelta(minutes=int(time_settings.get("timezone", ""))))
    except (TypeError, ValueError, OverflowError) as err:
        # 整数でない値と、timezone が受け付ける範囲 (±24 時間未満) の外の値。
        raise DecoError("Deco returned an invalid timezone") from err


def _header(line: str, *, tz: timezone) -> tuple[datetime, str] | None:
    """行の先頭の秒の時刻と重要度。読み取れなければ None。"""
    match = _LINE_RE.match(line)
    if match is None:
        return None
    try:
        second = datetime.strptime(match["time"], _TIME_FORMAT).replace(tzinfo=tz)
    except ValueError:
        return None
    if second.year > _MAX_YEAR:
        return None
    return second, str(match["level"])


def _parse(
    lines: Sequence[str], *, tz: timezone, before: _ParsedLine | None
) -> list[_ParsedLine]:
    """
    各行に時刻と、その秒の中での順番を付ける。before は lines の直前の行 (分からなければ None)。

    時刻を読み取れない行 (複数行のメッセージの続きなど) は直前の行と同じ秒の次の順番にし、
    先頭にあって直前の行が分からないものは時刻を決められないので除く。
    """
    parsed: list[_ParsedLine] = []
    for line in lines:
        previous = parsed[-1] if parsed else before
        header = _header(line, tz=tz)
        if header is None:
            if previous is not None:
                parsed.append(
                    _ParsedLine(previous.second, previous.position + 1, "unknown", line)
                )
            continue
        second, level = header
        if previous is not None and previous.second == second:
            position = previous.position + 1
        else:
            position = 0
        parsed.append(_ParsedLine(second, position, level, line))
    return parsed


def _lines(page: dict[str, Any]) -> list[str]:
    """
    ログの 1 ページの行。

    Raises:
        DecoError: logList が {"content": <文字列>} の並びでない。
    """
    items = page.get("logList") or []
    if not isinstance(items, list) or not all(
        isinstance(item, dict) and isinstance(item.get("content"), str)
        for item in items
    ):
        raise DecoError("Deco returned an unexpected log page")
    return [item["content"] for item in items]


def _tail(lines: Sequence[str]) -> tuple[str, ...]:
    """
    カーソルに持つ、最後の行の並び。

    最後の _TAIL_LINES 行に、2 つ以上の秒の行が入るまで遡る。同じ秒の行は同じ内容が繰り返されうるが、
    時刻の違う行を含む並びは、Deco の時計が戻らない限り繰り返されないので、次の回にこの並びの位置を区別できる。
    """
    start = max(len(lines) - _TAIL_LINES, 0)
    seconds = {m["time"] for line in lines[start:] if (m := _LINE_RE.match(line))}
    while start > 0 and len(seconds) < 2:  # noqa: PLR2004 - 2 つの秒
        start -= 1
        if m := _LINE_RE.match(lines[start]):
            seconds.add(m["time"])
    return tuple(lines[start:])


def _sent_end(
    lines: Sequence[str], *, first: int, total: int, after: LogCursor
) -> int | None:
    """
    スナップショットのうち、after までに送った行の直後の位置 (スナップショットの先頭からの行数)。

    lines はスナップショットの first 行目から最後 (total 行) までの行。Deco は行を末尾に足して先頭から消すので、
    送った行の直後は after.total 行目より後にはない。その範囲で after.tail と一致する最も後ろの位置を返す
    (古い行が消えて after.tail の後ろの一部だけがスナップショットの先頭に残っていれば、その長さ)。lines の範囲に
    無ければ None (より古い行を読めば決まりうる)。同じ並びが繰り返されて区別できないときは、消えた行が最も少ないと
    みなす。
    """
    tail = after.tail
    for end in range(min(after.total, total), 0, -1):
        width = min(len(tail), end)
        if end - width < first:
            break
        if lines[end - 1 - first] != tail[-1]:
            continue
        window = lines[end - width - first : end - first]
        if list(window) == list(tail[-width:]):
            return end
    return None


def _read_snapshot(
    client: DecoClient, *, after: LogCursor | None
) -> tuple[list[str], int, int | None]:
    """
    ログのスナップショットを作り、after の後の行を選ぶのに要るページまでを読む。

    最新のページから遡り、送った位置が決まるところまで読む。after が None なら全部のページを読む。
    戻り値は、読んだ行 (Deco が持つ順) と、スナップショットの全部の行数と、読んだ行の中での送った行の直後の位置
    (after が None のときと、送った行がスナップショットに無いときは None)。

    Raises:
        DecoError: Deco の失敗、または応答の形が想定と違う。
    """
    client.build_system_log(level=_ALL_LEVELS)
    first_page = client.read_system_log(index=0, limit=_PAGE_SIZE)
    pages_count = first_page.get("totalNum")
    if not isinstance(pages_count, int) or pages_count > _MAX_PAGES:
        raise DecoError("Deco returned an unexpected log page")
    # 新しいページから順に読んで溜め、最後に古い順へ並べ直す。
    pages: list[list[str]] = []
    total = 0
    end: int | None = None
    for index in range(pages_count - 1, -1, -1):
        page = (
            _lines(first_page)
            if index == 0
            else _lines(client.read_system_log(index=index, limit=_PAGE_SIZE))
        )
        if not pages:
            total = index * _PAGE_SIZE + len(page)
        pages.append(page)
        if after is None:
            continue
        lines = [line for read in reversed(pages) for line in read]
        end = _sent_end(lines, first=index * _PAGE_SIZE, total=total, after=after)
        if end is not None:
            break
    lines = [line for read in reversed(pages) for line in read]
    first = total - len(lines)
    return lines, total, None if end is None else end - first


def read_new_logs(
    client: DecoClient, *, after: LogCursor | None
) -> tuple[list[LogEntry], LogCursor | None]:
    """
    after より後の行と、それを送った後の位置を返す。after が None なら Deco が持つ全部の行を返す。

    ログのスナップショットを作ってから複数のページを読むので、呼び出し元はその間にほかの要求
    (別の level のスナップショットを作る要求) を同じ client に送らない。
    after が None のとき (サーバーの起動直後) は各行の順番を Deco が持つ並びから付け直すので、前に送ったときと
    違う順番を付けた行 (古い行が消えた秒・時計が戻った秒の行) は、Loki に重複して記録されるか、後に書かれた
    同じ内容の行と同じ時刻になって Loki で 1 つにまとめられうる。_POSITION_RETENTION より前の秒に時計が戻った
    ときも、同じ内容の行が 1 つにまとめられうる。

    Raises:
        DecoError: Deco の失敗、または応答の形が想定と違う。
    """
    tz = _offset(client.get_time_settings())
    lines, total, sent_end = _read_snapshot(client, after=after)
    for _ in range(_MAX_REBUILDS):
        if after is None or sent_end is not None:
            break
        lines, total, sent_end = _read_snapshot(client, after=after)
    start = sent_end or 0
    # 送った行の直後から読む行は、送った最後の行の続きとして時刻を決める (時刻の無い行がその続きでも)。
    before = None
    if after is not None and start > 0:
        second, position = after.last
        before = _ParsedLine(second, position, "unknown", "")
    parsed = _parse(lines[start:], tz=tz, before=before)
    positions = {} if after is None else dict(after.positions)
    entries: list[LogEntry] = []
    last = after.last if after is not None else None
    for p in parsed:
        position = max(p.position, positions.get(p.second, -1) + 1)
        positions[p.second] = position
        last = (p.second, position)
        entries.append(
            LogEntry(
                int(p.second.timestamp()) * 1_000_000_000 + position, p.level, p.line
            )
        )
    if last is None:
        return [], after
    newest = max(positions, default=None)
    positions = {
        second: position
        for second, position in positions.items()
        if newest is not None and newest - second <= _POSITION_RETENTION
    }
    return entries, LogCursor(total, last, _tail(lines), positions)
