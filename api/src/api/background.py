"""サーバーが動いている間、要求とは別に繰り返す処理 (ログの Loki への送信・スピードテストの定期実行)。"""

import asyncio
import logging
from datetime import timedelta

from api.service import DecoService
from deco import DecoAuthError, DecoClient, DecoError
from monitoring import (
    LogCursor,
    LokiClient,
    LokiError,
    LokiRejectedError,
    read_new_logs,
)

logger = logging.getLogger(__name__)

# 認証に失敗したときに延ばす間隔の上限。ルーターはログインの失敗の回数を制限するので、誤った PASSWORD で
# 試し続けて上限を使い切らないよう、失敗するたびに間隔を倍にする。
_MAX_AUTH_RETRY_INTERVAL = timedelta(hours=1)


def _after_auth_failure(delay: timedelta, *, interval: timedelta) -> timedelta:
    """認証に失敗した後、次に試すまでの間隔 (倍にし、上限は _MAX_AUTH_RETRY_INTERVAL と interval の長い方)。"""
    return min(delay * 2, max(_MAX_AUTH_RETRY_INTERVAL, interval))


async def ship_logs(
    service: DecoService[DecoClient], *, loki: LokiClient, interval: timedelta
) -> None:
    """
    Deco のログのうち、まだ送っていない行を interval ごとに Loki へ送り続ける。

    失敗した回はログに残し、送れなかった行は次の回に送る (次の回までに Deco から消えた行は送れない)。
    ルーターへのログインに失敗したときは、次の回までの間隔を延ばす。
    起動の直後は、Deco が持つ全部の行を送る (前に送った行は Loki が 1 つにまとめる)。
    """
    after: LogCursor | None = None
    delay = interval
    while True:
        try:
            after = await _ship_new_logs(service, loki=loki, after=after)
        except DecoAuthError as err:
            delay = _after_auth_failure(delay, interval=interval)
            logger.warning(
                "Failed to log in to Deco to ship logs (retrying in %s): %s", delay, err
            )
        except (DecoError, LokiError) as err:
            delay = interval
            logger.warning("Failed to ship Deco logs to Loki: %s", err)
        except Exception:
            # ルーターの想定外の応答などで 1 回失敗しても、送るのを止めない。
            delay = interval
            logger.exception("Unexpected error while shipping Deco logs to Loki")
        else:
            delay = interval
        await asyncio.sleep(delay.total_seconds())


async def _ship_new_logs(
    service: DecoService[DecoClient], *, loki: LokiClient, after: LogCursor | None
) -> LogCursor | None:
    """
    after より後の行を送り、次の回に送り始める位置を返す。

    Raises:
        DecoError: ログを読めなかった。
        LokiError: Loki へ送れなかった (送り直せば届きうる)。
    """
    # build と複数ページの read の間に、別の要求のスナップショットの作り直しを挟まないよう 1 回の run で読む。
    entries, cursor = await service.run(read_new_logs, service.client, after=after)
    if entries:
        try:
            await asyncio.to_thread(loki.push, entries)
        except LokiRejectedError as err:
            # 受け付けなかった行は送り直しても受け付けないので、次の回はその後の行から送る。
            logger.warning("Loki rejected some Deco log lines: %s", err)
    return cursor


async def run_speedtests(
    service: DecoService[DecoClient], *, interval: timedelta
) -> None:
    """
    interval ごとに Deco にスピードテストを始めさせ続ける。結果は /api/metrics が読む。

    起動の直後には測らない (開発中の再起動のたびに回線を使わないため)。失敗した回はログに残して次の回を待つ。
    ルーターへのログインに失敗したときは、次の回までの間隔を延ばす。
    """
    delay = interval
    while True:
        await asyncio.sleep(delay.total_seconds())
        try:
            await service.run(service.client.start_speedtest)
        except DecoAuthError as err:
            delay = _after_auth_failure(delay, interval=interval)
            logger.warning(
                "Failed to log in to Deco to start a speed test (retrying in %s): %s",
                delay,
                err,
            )
        except DecoError as err:
            delay = interval
            logger.warning("Failed to start a speed test: %s", err)
        except Exception:
            # ルーターの想定外の応答などで 1 回失敗しても、測るのを止めない。
            delay = interval
            logger.exception("Unexpected error while starting a speed test")
        else:
            delay = interval
