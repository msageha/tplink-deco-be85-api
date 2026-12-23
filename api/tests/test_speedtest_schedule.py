"""SPEEDTEST_INTERVAL: その間隔 (秒) ごとに Deco にスピードテストを始めさせる (README「スピードテストの定期実行」)。"""

import time
from pathlib import Path

from tests.fake_tmp import FakeTmp
from tests.harness import ROUTER_PASSWORD, FakeDeco, RouterCall, run_api

_SPEEDTEST = "admin/device?form=speedtest"
_START = RouterCall(_SPEEDTEST, "write", None)


def test_speed_tests_start_every_interval_but_not_at_startup(tmp_path: Path) -> None:
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
    ):
        router.respond_result(_SPEEDTEST, result={}, operation="write")
        with run_api(
            deco_host=router.url,
            tmp=app,
            log_path=tmp_path / "uvicorn.log",
            env={"SPEEDTEST_INTERVAL": "1"},
        ) as api:
            assert api.get("/api/health").status_code == 200
            started = time.monotonic()
            starts_at_startup = router.calls.count(_START)
            deadline = started + 15
            while router.calls.count(_START) < 2 and time.monotonic() < deadline:
                time.sleep(0.05)

    assert starts_at_startup == 0
    assert router.calls.count(_START) >= 2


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
