"""
状態を変える要求 (GET・HEAD・OPTIONS 以外) は、ブラウザが付ける Origin の host[:port] が Host と違えば 403 で拒み、ルーターに届けない。

Origin の無い要求 (curl などのブラウザ以外の client) が通ることは、Origin を付けないほかのテストが確かめている。
"""

from typing import Any

from hypothesis import assume, example, given, strategies as st

from tests.harness import Stack

_REBOOT = "admin/device?form=system"

# ルーターの状態を変える要求の代表: luci の経路・TMP の経路・本文の無い POST (CORS の preflight を経ずにブラウザが送れる)。
_STATE_CHANGING_REQUESTS: list[tuple[str, dict[str, Any] | None]] = [
    ("/api/reboot", {"confirm": True, "macs": ["AA-BB-CC-DD-EE-FF"]}),
    ("/api/wireless", {"band": "band6", "enable": False}),
    ("/api/login", None),
]

_hosts = st.one_of(
    st.from_regex(
        r"[a-z0-9]([a-z0-9-]{0,8}[a-z0-9])?(\.[a-z0-9]{1,6}){0,2}", fullmatch=True
    ),
    st.ip_addresses(v=4).map(str),
    st.ip_addresses(v=6).map(lambda address: f"[{address}]"),
)
# Host の照合 (tests/test_trusted_host.py) を通る名前。ほかの名前の Host は、Origin を見る前に 400 で断る。
_accepted_hosts = st.sampled_from(["localhost", "127.0.0.1"])
_ports = st.none() | st.integers(min_value=1, max_value=65535)
_schemes = st.sampled_from(["http", "https"])


def _authority(host: str, *, port: int | None) -> str:
    return host if port is None else f"{host}:{port}"


@st.composite
def _cross_origin(draw: st.DrawFn) -> tuple[str, str]:
    """(Host, Origin) のうち、Origin の host[:port] が Host と違う組。"""
    host, port = draw(_accepted_hosts), draw(_ports)
    other_ports = st.integers(min_value=1, max_value=65535).filter(lambda p: p != port)
    if port is not None:
        other_ports |= st.none()
    other_host, other_port = draw(
        st.one_of(
            # ホストが同じで、ポートだけが違うか省かれた Origin
            other_ports.map(lambda p: (host, p)),
            # ポートが同じで、ホストだけが違う Origin
            _hosts.filter(lambda h: h != host).map(lambda h: (h, port)),
            st.tuples(_hosts, _ports),
        )
    )
    origin_authority = _authority(other_host, port=other_port)
    assume(origin_authority != _authority(host, port=port))
    return _authority(host, port=port), f"{draw(_schemes)}://{origin_authority}"


@given(
    host_and_origin=_cross_origin()
    | st.tuples(st.just("127.0.0.1:8000"), st.just("null")),
    request=st.sampled_from(_STATE_CHANGING_REQUESTS),
)
@example(
    host_and_origin=("localhost:8000", "http://localhost:8001"),
    request=_STATE_CHANGING_REQUESTS[0],
)
@example(
    host_and_origin=("localhost", "https://attacker.example"),
    request=_STATE_CHANGING_REQUESTS[2],
)
def test_state_changing_request_from_other_origin_is_rejected_without_contacting_router(
    *,
    stack: Stack,
    host_and_origin: tuple[str, str],
    request: tuple[str, dict[str, Any] | None],
) -> None:
    stack.reset_logged_out()
    host, origin = host_and_origin
    path, body = request

    response = stack.api.post(path, json=body, headers={"Host": host, "Origin": origin})

    assert response.status_code == 403
    assert stack.router.arrivals == []
    assert stack.app.calls == []
    assert stack.app.auth_attempts == 0


@given(host=_accepted_hosts, port=_ports, scheme=_schemes)
def test_state_changing_request_from_same_origin_reaches_router(
    *, stack: Stack, host: str, port: int | None, scheme: str
) -> None:
    # reverse proxy の後ろでは、Host はブラウザが開いたアドレスのまま転送される (README)
    stack.reset()
    stack.router.respond_result(_REBOOT, result={}, operation="reboot")
    authority = _authority(host, port=port)

    response = stack.api.post(
        "/api/reboot",
        json={"confirm": True, "macs": ["AA-BB-CC-DD-EE-FF"]},
        headers={"Host": authority, "Origin": f"{scheme}://{authority}"},
    )

    assert response.status_code == 200
    assert [c.operation for c in stack.router.calls if c.path == _REBOOT] == ["reboot"]
