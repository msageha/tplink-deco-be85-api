"""サーバーが動いている間、要求とは別に繰り返す処理 (ログの Loki への送信・スピードテストの定期実行)。"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Never

from api.models import SpeedTest
from api.service import ClientService
from deco import DecoClient, DecoError
from monitoring import (
    LogCursor,
    LokiClient,
    LokiError,
    LokiRejectedError,
    read_new_logs,
)

logger = logging.getLogger(__name__)

# スピードテストの間隔は 1 日などと長いので、失敗した回 (停電の後で Deco がまだ起動していないなど) は
# 間隔を待たずにやり直す。
_SPEEDTEST_RETRY_INTERVAL = timedelta(minutes=10)
# 測定は 1 分ほどで終わる。結果を読み直す間隔と、測れなかったとみなすまでの時間。
_SPEEDTEST_POLL_INTERVAL = timedelta(seconds=5)
_SPEEDTEST_TIMEOUT = timedelta(minutes=5)


async def _repeat(
    work: Callable[[], Awaitable[timedelta]], *, action: str, retry_interval: timedelta
) -> Never:
    """
    work を、work が返した時間を空けて繰り返す。

    失敗した回はログに残し (action は work がすることの英語)、retry_interval の後にやり直す。
    """
    while True:
        delay = retry_interval
        try:
            delay = await work()
        except (DecoError, LokiError) as err:
            logger.warning("Failed to %s: %s", action, err)
        except Exception:
            # ルーターの想定外の応答などで 1 回失敗しても、繰り返すのを止めない。
            logger.exception("Unexpected error while trying to %s", action)
        await asyncio.sleep(delay.total_seconds())


async def ship_logs(
    service: ClientService[DecoClient], *, loki: LokiClient, interval: timedelta
) -> Never:
    """
    Deco のログのうち、まだ送っていない行を interval ごとに Loki へ送り続ける。

    送れなかった行は次の回に送る (次の回までに Deco から消えた行は送れない)。
    起動の直後は、Deco が持つ全部の行を送る (前に送った行は Loki が 1 つにまとめる)。
    """
    sent: LogCursor | None = None

    async def ship_new_logs() -> timedelta:
        nonlocal sent
        # build と複数ページの read の間に、別の要求のスナップショットの作り直しを挟まないよう 1 回の run で読む。
        entries, cursor = await service.run(read_new_logs, service.client, after=sent)
        if entries:
            try:
                await asyncio.to_thread(loki.push, entries)
            except LokiRejectedError as err:
                # 受け付けなかった行は送り直しても受け付けないので、次の回はその後の行から送る。
                logger.warning("Loki rejected some Deco log lines: %s", err)
        sent = cursor
        return interval

    await _repeat(
        ship_new_logs, action="ship Deco logs to Loki", retry_interval=interval
    )


async def run_speedtests(
    service: ClientService[DecoClient], *, interval: timedelta
) -> Never:
    """
    前回の測定から interval が経つたびに、Deco にスピードテストをさせ続ける。結果は /api/metrics が読む。

    前回の測定は Deco が持つ時刻で判断するので、サーバーを起動し直しても間隔は変わらず、Deco アプリなどで
    測った分も数える。
    """

    async def read_result() -> SpeedTest:
        return SpeedTest.model_validate(
            await service.run(service.client.get_speedtest_result)
        )

    async def measure_if_due() -> timedelta:
        result = await read_result()
        last_tested = result.last_speed_test_time
        # 一度も測っていなければ時刻が無いので、すぐに測る。
        elapsed = time.time() - (last_tested or 0)
        # Deco の時計が進んでいると未来の時刻になる。ずれが間隔より小さければ、その時刻から interval が経つまで待つ
        # (すぐに測ると、再起動のたびに測り直す)。それ以上のずれは、待つ時間が長くなりすぎるので待つ基準にしない。
        if abs(elapsed) < interval.total_seconds():
            return interval - timedelta(seconds=elapsed)
        await service.run(service.client.start_speedtest)
        deadline = time.monotonic() + _SPEEDTEST_TIMEOUT.total_seconds()
        while result.status == "fail" or result.last_speed_test_time in {
            None,
            last_tested,
        }:
            if time.monotonic() >= deadline:
                raise DecoError(
                    "Deco accepted the speed test but reported no new result "
                    f"(status: {result.status!r})"
                )
            await asyncio.sleep(_SPEEDTEST_POLL_INTERVAL.total_seconds())
            result = await read_result()
        return interval

    await _repeat(
        measure_if_due,
        action="run a speed test",
        retry_interval=min(interval, _SPEEDTEST_RETRY_INTERVAL),
    )
