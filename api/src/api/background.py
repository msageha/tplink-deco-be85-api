"""サーバーが動いている間、要求とは別に繰り返す処理 (ログの Loki への送信・スピードテストの定期実行)。"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Never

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


async def _repeat(
    work: Callable[[], Awaitable[None]], *, action: str, interval: timedelta
) -> Never:
    """work を interval を空けて繰り返す。失敗した回はログに残し (action は work がすることの英語)、次の回に進む。"""
    while True:
        try:
            await work()
        except (DecoError, LokiError) as err:
            logger.warning("Failed to %s: %s", action, err)
        except Exception:
            # ルーターの想定外の応答などで 1 回失敗しても、繰り返すのを止めない。
            logger.exception("Unexpected error while trying to %s", action)
        await asyncio.sleep(interval.total_seconds())


async def ship_logs(
    service: ClientService[DecoClient], *, loki: LokiClient, interval: timedelta
) -> Never:
    """
    Deco のログのうち、まだ送っていない行を interval ごとに Loki へ送り続ける。

    送れなかった行は次の回に送る (次の回までに Deco から消えた行は送れない)。
    起動の直後は、Deco が持つ全部の行を送る (前に送った行は Loki が 1 つにまとめる)。
    """
    sent: LogCursor | None = None

    async def ship_new_logs() -> None:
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

    await _repeat(ship_new_logs, action="ship Deco logs to Loki", interval=interval)


async def run_speedtests(
    service: ClientService[DecoClient], *, interval: timedelta
) -> Never:
    """
    interval ごとに Deco にスピードテストを始めさせ続ける。結果は /api/metrics が読む。

    起動の直後には測らない (開発中の再起動のたびに回線を使わないため)。
    """
    await asyncio.sleep(interval.total_seconds())
    await _repeat(
        lambda: service.run(service.client.start_speedtest),
        action="start a speed test",
        interval=interval,
    )
