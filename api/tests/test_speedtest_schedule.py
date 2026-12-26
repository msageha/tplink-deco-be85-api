"""SPEEDTEST_INTERVAL: その間隔 (秒) ごとに Deco にスピードテストを始めさせる (README「スピードテストの定期実行」)。"""

import time
from pathlib import Path
from typing import Any

from tests.fake_tmp import FakeTmp
from tests.harness import ROUTER_PASSWORD, FakeDeco, RouterCall, run_api

_SPEEDTEST = "admin/device?form=speedtest"
# 実機は、type と is_auto のどちらかが欠けると、成功を返しながら測定を始めない。
_START = RouterCall(_SPEEDTEST, "write", {"type": "single", "is_auto": True})


def _started(router: FakeDeco) -> int:
    return router.calls.count(_START)


def _wait_for_starts(router: FakeDeco, *, count: int) -> None:
    deadline = time.monotonic() + 15
    while _started(router) < count and time.monotonic() < deadline:
        time.sleep(0.05)
    assert _started(router) >= count


def test_speed_tests_start_every_interval(tmp_path: Path) -> None:
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
    ):
        router.respond_result(_SPEEDTEST, result={"ever_tested": False})

        def measure(_: object) -> dict[str, Any]:
            router.respond_result(
                _SPEEDTEST,
                result={"ever_tested": True, "last_speed_test_time": int(time.time())},
            )
            return {"error_code": 0, "result": {}}

        router.respond(_SPEEDTEST, envelope=measure, operation="write")
        with run_api(
            deco_host=router.url,
            tmp=app,
            log_path=tmp_path / "uvicorn.log",
            env={"SPEEDTEST_INTERVAL": "1"},
        ):
            _wait_for_starts(router, count=2)


def test_speed_test_starts_when_interval_has_passed_since_last_test(
    tmp_path: Path,
) -> None:
    """サーバーを起動してからではなく、Deco が最後に測った時刻から SPEEDTEST_INTERVAL が経ったときに測る。"""
    interval = 3600
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
    ):
        due = int(time.time()) + 5
        router.respond_result(
            _SPEEDTEST,
            result={"ever_tested": True, "last_speed_test_time": due - interval},
        )
        router.respond_result(_SPEEDTEST, result={}, operation="write")
        with run_api(
            deco_host=router.url,
            tmp=app,
            log_path=tmp_path / "uvicorn.log",
            env={"SPEEDTEST_INTERVAL": str(interval)},
        ):
            while time.time() < due - 0.5:
                assert _started(router) == 0
                time.sleep(0.05)
            _wait_for_starts(router, count=1)
            time.sleep(1.5)

            assert _started(router) == 1


def test_speed_tests_are_not_started_without_interval(tmp_path: Path) -> None:
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
        run_api(
            deco_host=router.url, tmp=app, log_path=tmp_path / "uvicorn.log"
        ) as api,
    ):
        assert api.get("/api/health").status_code == 200
        time.sleep(1.5)

        assert _START not in router.calls
