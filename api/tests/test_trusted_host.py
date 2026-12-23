"""
Host の照合: localhost・127.0.0.1 と ALLOWED_HOSTS の名前の Host だけを受け、ほかは 400 で断る (README「起動」)。

DNS rebinding で、攻撃者のドメインの名前のままこのサーバーに届く要求を断るため。
"""

from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import pytest
import requests

from tests.fake_tmp import FakeTmp
from tests.harness import ROUTER_PASSWORD, Api, FakeDeco, Stack, run_api


def _get_with_host(
    api: Api, *, host: str, path: str = "/api/health"
) -> requests.Response:
    with requests.Session() as session:
        # 実行環境の HTTP_PROXY などを使わず、loopback の API サーバーへ直接つなぐ。
        session.trust_env = False
        return session.get(
            f"{api.base_url}{path}",
            headers={"Host": host},
            timeout=30,
            allow_redirects=False,
        )


@contextmanager
def _api(tmp_path: Path, *, env: dict[str, str]) -> Generator[Api]:
    with (
        FakeDeco.serve() as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
        run_api(
            deco_host=router.url, tmp=app, log_path=tmp_path / "uvicorn.log", env=env
        ) as api,
    ):
        yield api


@pytest.mark.parametrize("host", ["localhost", "localhost:8000", "127.0.0.1:18000"])
def test_loopback_hosts_are_accepted_by_default(*, stack: Stack, host: str) -> None:
    stack.reset()

    assert _get_with_host(stack.api, host=host).status_code == 200


@pytest.mark.parametrize(
    "host", ["attacker.example", "attacker.example:8000", "localhost.attacker.example"]
)
def test_other_hosts_are_rejected_by_default(*, stack: Stack, host: str) -> None:
    stack.reset()

    response = _get_with_host(stack.api, path="/api/devices", host=host)

    assert response.status_code == 400
    assert stack.router.arrivals == []


def test_state_changing_request_with_other_host_is_rejected_before_origin_check(
    stack: Stack,
) -> None:
    """DNS rebinding では Origin も Host と同じ攻撃者のドメインになるので、Origin の照合では止まらない。"""
    stack.reset()

    response = stack.api.post(
        "/api/login",
        headers={"Host": "attacker.example", "Origin": "http://attacker.example"},
    )

    assert response.status_code == 400
    assert stack.router.arrivals == []


def test_allowed_hosts_are_accepted_in_addition_to_loopback(tmp_path: Path) -> None:
    """ALLOWED_HOSTS は `,` 区切りで、大文字小文字と前後の空白を問わず、port を除いた名前 (IPv6 は角括弧付き) で照合する。"""
    env = {
        "ALLOWED_HOSTS": "Deco-API.example.net, deco-api, [fd00::1], www.dash.example"
    }
    with _api(tmp_path, env=env) as api:
        statuses = {
            host: _get_with_host(api, host=host).status_code
            for host in (
                "deco-api.example.net",
                "deco-api:8000",
                "[fd00::1]:8000",
                "localhost",
                "attacker.example",
                # www. の付く名前だけを許しても、付かない名前を www. へ redirect せずに断る。
                "dash.example",
            )
        }

    assert statuses == {
        "deco-api.example.net": 200,
        "deco-api:8000": 200,
        "[fd00::1]:8000": 200,
        "localhost": 200,
        "attacker.example": 400,
        "dash.example": 400,
    }


@pytest.mark.parametrize(
    "value", ["deco-api:8000", "https://deco-api.example.net"], ids=["port", "scheme"]
)
def test_allowed_hosts_with_more_than_a_name_stop_startup(
    *, tmp_path: Path, value: str
) -> None:
    with (
        pytest.raises(RuntimeError, match="exited during startup"),
        _api(tmp_path, env={"ALLOWED_HOSTS": value}),
    ):
        pass
