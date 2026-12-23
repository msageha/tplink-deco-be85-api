"""
DECO_CERT_SHA256: Deco の HTTPS の証明書を fingerprint で固定し、違う証明書の相手には接続しない (README「起動」)。

Deco の証明書は自己署名で CA では確かめられないので、ルーターとの間に入った相手にパスワードを渡さないため。
"""

from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes

from tests.fake_tmp import FakeTmp, tls_cert
from tests.harness import ROUTER_PASSWORD, Api, FakeDeco, run_api

_DEVICE_LIST = "admin/device?form=device_list"


def _fingerprint() -> str:
    cert_path, _ = tls_cert()
    cert = x509.load_pem_x509_certificate(Path(cert_path).read_bytes())
    return cert.fingerprint(hashes.SHA256()).hex()


@contextmanager
def _api(
    tmp_path: Path, *, cert_sha256: str, tls: bool = True
) -> Generator[tuple[FakeDeco, Api]]:
    with (
        FakeDeco.serve(tls=tls) as router,
        FakeTmp.serve(password=ROUTER_PASSWORD) as app,
        run_api(
            deco_host=router.url,
            tmp=app,
            log_path=tmp_path / "uvicorn.log",
            env={"DECO_CERT_SHA256": cert_sha256},
        ) as api,
    ):
        yield router, api


def test_deco_with_the_pinned_certificate_is_used(tmp_path: Path) -> None:
    """fingerprint は openssl x509 -fingerprint が出す、`:` 区切りの大文字の形でもよい。"""
    pinned = ":".join(f"{byte:02X}" for byte in bytes.fromhex(_fingerprint()))
    with _api(tmp_path, cert_sha256=pinned) as (router, api):
        router.respond_result(
            _DEVICE_LIST, result={"device_list": [{"mac": "AA-BB-CC-DD-EE-FF"}]}
        )

        response = api.get("/api/devices")

    assert response.status_code == 200
    assert [device["mac"] for device in response.json()] == ["AA-BB-CC-DD-EE-FF"]


def test_deco_with_another_certificate_is_not_sent_the_password(tmp_path: Path) -> None:
    other = "00" * 32
    with _api(tmp_path, cert_sha256=other) as (router, api):
        response = api.get("/api/devices")
        arrivals = router.arrivals

    assert response.status_code == 504
    # TLS の接続の後、HTTP の要求 (ログインの手順を含む) を 1 つも送らない。
    assert arrivals == []


def test_empty_certificate_pinning_is_unset(tmp_path: Path) -> None:
    """compose の `${DECO_CERT_SHA256:-}` などが渡す空の値は未設定と同じで、http の Deco にもつなぐ。"""
    with _api(tmp_path, cert_sha256="", tls=False) as (router, api):
        router.respond_result(_DEVICE_LIST, result={"device_list": []})

        response = api.get("/api/devices")

    assert response.status_code == 200


@pytest.mark.parametrize(
    ("tls", "cert_sha256"),
    [(False, "valid"), (True, "not-a-fingerprint"), (True, ":::")],
    ids=["http-deco-host", "malformed", "separators-only"],
)
def test_invalid_certificate_pinning_stops_startup(
    *, tmp_path: Path, tls: bool, cert_sha256: str
) -> None:
    """http の DECO_HOST では固定する証明書が無いので、固定したつもりで平文のまま送らないよう起動しない。"""
    value = _fingerprint() if cert_sha256 == "valid" else cert_sha256
    with (
        pytest.raises(RuntimeError, match="exited during startup"),
        _api(tmp_path, cert_sha256=value, tls=tls),
    ):
        pass
