import logging
from collections.abc import Callable, Iterable
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import ValidationError

from api.models import (
    ClientDevice,
    CloudDeviceInfo,
    DashboardSummary,
    DecoNode,
    DestructiveOperationRequest,
    DeviceMode,
    FirmwareStatus,
    MacClone,
    OperationRequest,
    Performance,
    RawRequest,
    RebootRequest,
    SpeedTest,
    SystemLogRequest,
    TimeSettings,
    WifiBand,
    WifiNetwork,
    WirelessConfig,
    WirelessConfigUpdate,
    WirelessPower,
    WlanBandToggle,
)
from api.service import ClientService
from deco import (
    LUCI_OPERATIONS,
    TMP_OPERATIONS,
    DecoAuthError,
    DecoClient,
    DecoConnectionError,
    DecoError,
    DecoSessionError,
    Effect,
    LuciOperation,
    TmpClient,
    TmpOperation,
)
from monitoring import (
    CONTENT_TYPE,
    ClientTraffic,
    History,
    HistoryRange,
    NetworkStatus,
    PrometheusClient,
    render,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api")


def _get_service(request: Request) -> ClientService[DecoClient]:
    # app.state は型を持たない入れ物で、main.py の lifespan が ClientService を入れる。
    return cast("ClientService[DecoClient]", request.app.state.deco)


def _get_tmp_service(request: Request) -> ClientService[TmpClient]:
    # app.state は型を持たない入れ物で、main.py の lifespan が ClientService を入れる。
    return cast("ClientService[TmpClient]", request.app.state.tmp)


def _get_prometheus(request: Request) -> ClientService[PrometheusClient]:
    # main.py の lifespan が、PROMETHEUS_URL があれば ClientService を、無ければ None を入れる。
    prometheus = cast(
        "ClientService[PrometheusClient] | None", request.app.state.prometheus
    )
    if prometheus is None:
        raise HTTPException(
            status_code=404, detail="History is unavailable: PROMETHEUS_URL is not set"
        )
    return prometheus


type Service = Annotated[ClientService[DecoClient], Depends(_get_service)]
type TmpService = Annotated[ClientService[TmpClient], Depends(_get_tmp_service)]
type Prometheus = Annotated[ClientService[PrometheusClient], Depends(_get_prometheus)]


def _object(value: Any) -> dict[str, Any]:
    """
    ルーターの応答の入れ子の値を object として読む。無ければ空として扱う。

    Raises:
        DecoError: object でない (ルーターの不正な応答)。
    """
    if value is None or value == []:  # 空の Lua テーブルは [] でも返る
        return {}
    if not isinstance(value, dict):
        raise DecoError("Deco returned an unexpected response: not a JSON object")
    return cast("dict[str, Any]", value)


def _internet_online(internet: dict[str, Any]) -> bool | None:
    """
    `admin/network?form=internet` の応答で、IPv4 か IPv6 のどちらかがインターネットにつながっているか。

    ルーターがどちらの状態も返さなければ None。

    Raises:
        DecoError: 状態が文字列でない (ルーターの不正な応答)。
    """
    statuses = [
        _object(internet.get(version)).get("inet_status")
        for version in ("ipv4", "ipv6")
    ]
    if not all(status is None or isinstance(status, str) for status in statuses):
        raise DecoError("Deco returned an unexpected response: inet_status")
    if all(status is None for status in statuses):
        return None
    return "online" in statuses


@router.get("/health", tags=["system"])
async def health(*, service: Service, tmp: TmpService) -> dict[str, Any]:
    """ルーターに触れずに、サーバー状態とログイン状況 (luci・TMP) を返す。"""
    return {
        "status": "ok",
        "host": service.client.host,
        "logged_in": service.client.logged_in,
        # TMP の要求の実行中は、その完了 (最長 TIMEOUT 秒) を待たずにセッションの有無だけを返す。
        "tmp_connected": (
            tmp.client.connected
            if tmp.busy
            else await tmp.run(tmp.client.check_connected)
        ),
    }


@router.post("/login", tags=["system"])
async def login(service: Service) -> dict[str, Any]:
    await service.run(service.client.login)
    return {"logged_in": True}


@router.post("/logout", tags=["system"])
async def logout(service: Service) -> dict[str, Any]:
    await service.run(service.client.logout)
    return {"logged_in": False}


@router.get("/dashboard", tags=["status"])
async def dashboard(service: Service) -> DashboardSummary:
    """回線 / CPU / メモリ / Deco 台数 / 接続数の概況。"""
    decos = await service.run(service.client.get_device_list)
    clients = await service.run(service.client.get_client_list)
    performance = await service.run(service.client.get_performance)
    wan = _object((await service.run(service.client.get_wan)).get("wan"))
    wan_ip = _object(wan.get("ip_info")).get("ip")
    internet = await service.run(service.client.get_internet)
    return DashboardSummary(
        internet_online=_internet_online(internet) is True,
        connection_type=wan.get("dial_type"),
        wan_ipv4=wan_ip,
        cpu_usage=performance.get("cpu_usage"),
        mem_usage=performance.get("mem_usage"),
        deco_count=len(decos),
        online_clients=sum(
            1 for c in clients if ClientDevice.model_validate(c).online is True
        ),
        decos=[DecoNode.model_validate(d) for d in decos],
    )


@router.get(
    "/metrics",
    tags=["status"],
    response_class=PlainTextResponse,
    responses={200: {"content": {CONTENT_TYPE: {}}}},
)
async def prometheus_metrics(service: Service) -> PlainTextResponse:
    """
    インターネットの接続・Deco と端末の台数・通信量・CPU とメモリ・直近のスピードテストを Prometheus の text format で返す。

    通信量はオンラインの端末の値で、ルーターが値を返さなかったもの (合計は、値を返さなかった端末があるとき) は
    sample を省く。Deco が一部の問い合わせにエラーか不正な応答を返したら、読めた値だけを返し、
    deco_scrape_success で読めなかった問い合わせを示す。
    """
    reader = _MetricsReader(service)
    client = service.client
    decos = await reader.read(
        "device_list",
        fetch=client.get_device_list,
        parse=lambda result: [DecoNode.model_validate(d) for d in result],
    )
    every_client = await reader.read(
        "client_list",
        fetch=client.get_client_list,
        parse=lambda result: [ClientDevice.model_validate(c) for c in result],
    )
    performance = await reader.read(
        "performance", fetch=client.get_performance, parse=Performance.model_validate
    )
    internet_online = await reader.read(
        "internet", fetch=client.get_internet, parse=_internet_online
    )
    speedtest = await reader.read(
        "speedtest", fetch=client.get_speedtest_result, parse=SpeedTest.model_validate
    )
    clients = (
        None if every_client is None else [c for c in every_client if c.online is True]
    )
    tested = speedtest is not None and speedtest.ever_tested is True
    status = NetworkStatus(
        internet_online=internet_online,
        online_nodes=(
            None if decos is None else sum(1 for d in decos if d.online is True)
        ),
        online_clients=None if clients is None else len(clients),
        cpu_usage_ratio=None if performance is None else performance.cpu_usage,
        memory_usage_ratio=None if performance is None else performance.mem_usage,
        down_kbps=None if clients is None else _total(c.down_speed for c in clients),
        up_kbps=None if clients is None else _total(c.up_speed for c in clients),
        speedtest_down_kbps=_measured(speedtest.down_speed) if tested else None,
        speedtest_up_kbps=_measured(speedtest.up_speed) if tested else None,
        speedtest_timestamp=speedtest.last_speed_test_time if tested else None,
        # 端末ごとの系列は MAC アドレスで見分けるので、MAC アドレスの無いものは合計にだけ含める。
        clients=[
            ClientTraffic(
                mac=c.mac, name=c.name or "", down_kbps=c.down_speed, up_kbps=c.up_speed
            )
            for c in clients or []
            if c.mac is not None
        ],
        sources=reader.succeeded,
    )
    return PlainTextResponse(render(status), media_type=CONTENT_TYPE)


class _MetricsReader:
    """/api/metrics のための Deco への問い合わせと、問い合わせごとの成否。"""

    def __init__(self, service: ClientService[DecoClient]) -> None:
        self._service = service
        self.succeeded: dict[str, bool] = {}

    async def read[R, T](
        self, source: str, *, fetch: Callable[[], R], parse: Callable[[R], T]
    ) -> T | None:
        """
        fetch の応答を parse した値。Deco がエラーか不正な応答を返したら None。

        Raises:
            DecoAuthError: ログインできない。続けると失敗するログインを繰り返し、実機の回数制限を使うため。
            DecoConnectionError: Deco に届かない。続けると残りの問い合わせもそれぞれ timeout まで待つため。
            DecoSessionError: 再ログインしたセッションも拒まれた。続けると問い合わせごとにログインし直すため。
        """
        try:
            value = parse(await self._service.run(fetch))
        except DecoAuthError, DecoConnectionError, DecoSessionError:
            raise
        except DecoError as err:
            # 例外の文字列には応答の本文が入りうるので、ログには error_code だけを載せる。
            logger.warning(
                "Failed to read %s from Deco (error_code=%s)", source, err.error_code
            )
        except ValidationError:
            # 例外の文字列には応答の値 (端末の名前など) が入るので、ログに載せない。
            logger.warning("Deco returned an unexpected response for %s", source)
        else:
            self.succeeded[source] = True
            return value
        self.succeeded[source] = False
        return None


def _total(values: Iterable[int | None]) -> int | None:
    """端末ごとの値の合計。値を返さなかった端末があれば、合計は分からないので None。"""
    total = 0
    for value in values:
        if value is None:
            return None
        total += value
    return total


def _measured(value: int | None) -> int | None:
    """スピードテストの値。ルーターは測っていない値を負の数で返すので、None にする。"""
    return value if value is not None and value >= 0 else None


@router.get(
    "/history",
    tags=["status"],
    responses={404: {"description": "PROMETHEUS_URL が未設定で、推移を読めない"}},
)
async def history(
    prometheus: Prometheus,
    *,
    span: Annotated[
        HistoryRange, Query(alias="range", description="推移を読む直近の期間の長さ")
    ] = HistoryRange.HOURS_24,
) -> History:
    """/api/metrics を scrape している Prometheus から、ネットワークの状態の推移を読む。"""
    return await prometheus.run(prometheus.client.history, span)


@router.get("/devices", tags=["devices"])
async def devices(service: Service) -> list[DecoNode]:
    """Deco ユニット (メッシュノード) 一覧。"""
    raw = await service.run(service.client.get_device_list)
    return [DecoNode.model_validate(d) for d in raw]


@router.get("/clients", tags=["clients"])
async def clients(*, service: Service, online_only: bool = False) -> list[ClientDevice]:
    """接続クライアント一覧。"""
    raw = await service.run(service.client.get_client_list)
    items = [ClientDevice.model_validate(c) for c in raw]
    if online_only:
        items = [c for c in items if c.online is True]
    return items


@router.get("/clients/blocked", tags=["clients"])
async def clients_blocked(service: Service) -> list[ClientDevice]:
    """ブロック中のクライアント一覧。"""
    raw = await service.run(service.client.get_blocked_clients)
    return [ClientDevice.model_validate(c) for c in raw]


@router.get("/network/wan", tags=["network"])
async def network_wan(service: Service) -> dict[str, Any]:
    """WAN IPv4 ステータス。"""
    return await service.run(service.client.get_wan)


@router.get("/network/internet", tags=["network"])
async def network_internet(service: Service) -> dict[str, Any]:
    """インターネット接続情報 (IPv4 / IPv6)。"""
    return await service.run(service.client.get_internet)


@router.get("/network/lan", tags=["network"])
async def network_lan(service: Service) -> dict[str, Any]:
    """LAN / DHCP DNS / WAN IP。"""
    return await service.run(service.client.get_lan)


@router.get("/network/ipv6", tags=["network"])
async def network_ipv6(service: Service) -> dict[str, Any]:
    """IPv6 の有効状態。"""
    return await service.run(service.client.get_ipv6)


@router.get("/network/performance", tags=["network"])
async def network_performance(service: Service) -> Performance:
    """CPU / メモリ使用率。"""
    raw = await service.run(service.client.get_performance)
    return Performance.model_validate(raw)


@router.get("/network/mac-clone", tags=["network"])
async def network_mac_clone(service: Service) -> MacClone:
    """MAC クローン設定。"""
    raw = await service.run(service.client.get_mac_clone)
    return MacClone.model_validate(raw)


@router.get("/network/wan-mode", tags=["network"])
async def network_wan_mode(service: Service) -> dict[str, Any]:
    """WAN ポートの動作モード。"""
    return await service.run(service.client.get_wan_mode)


@router.get("/network/dhcp-dial", tags=["network"])
async def network_dhcp_dial(service: Service) -> dict[str, Any]:
    """WAN の DHCP 接続設定 (unicast など)。"""
    return await service.run(service.client.get_dhcp_dial)


@router.get("/network/igmp", tags=["network"])
async def network_igmp(service: Service) -> dict[str, Any]:
    """IGMP (マルチキャスト) 設定。"""
    return await service.run(service.client.get_igmp_setting)


@router.get("/network/fast-xmit", tags=["network"])
async def network_fast_xmit(service: Service) -> dict[str, Any]:
    """fast xmit (高速転送) の有効状態。"""
    return await service.run(service.client.get_fast_xmit_setting)


@router.get("/network/vlan", tags=["network"])
async def network_vlan(service: Service) -> dict[str, Any]:
    """VLAN (IPTV) 設定。"""
    return await service.run(service.client.get_vlan)


@router.get("/network/ddns", tags=["network"])
async def network_ddns(service: Service) -> dict[str, Any]:
    """DDNS の有効状態とドメイン。"""
    return await service.run(service.client.get_ddns)


# luci の Wi-Fi の設定が持たず、Deco アプリの経路 (TMP) だけが返す、band の host / guest の設定。
_TMP_ONLY_WIFI_FIELDS = {
    WifiNetwork.host: ("encryption_mode", "enable_wpa3"),
    WifiNetwork.guest: (
        "encryption_mode",
        "enable_wpa3",
        "host_isolation",
        "is_separate",
        "access_duration",
        "remain_time",
        "bandwidth_limit",
    ),
}
# TMP の MLO 専用の read だけが返す、MLO の host の設定。
_TMP_ONLY_MLO_FIELDS = ("encryption_mode", "band", "band_list")


@router.get("/wireless", tags=["wireless"])
async def wireless_get(*, service: Service, tmp: TmpService) -> WirelessConfig:
    """
    Wi-Fi 設定 (band ごとの host / guest と、MLO・IoT の Wi-Fi)。ssid / password は平文で返す。

    `POST /api/wireless/config` の settings で書ける設定は、同じ名前で返す。guest の `is_separate`・
    `access_duration`・`remain_time`・`bandwidth_limit` は、ルーターが返した値のまま返す (数値が文字列のことがある)。
    """
    wlan = await service.run(service.client.get_wlan)
    tmp_wlan = await tmp.run(tmp.client.get_wlan)
    for band in WifiBand:
        for network, fields in _TMP_ONLY_WIFI_FIELDS.items():
            settings = _object(wlan.get(band)).get(network)
            if isinstance(settings, dict):
                source = _object(_object(tmp_wlan.get(band)).get(network))
                cast("dict[str, Any]", settings).update(
                    {field: source[field] for field in fields if field in source}
                )
    # MLO の無い機器で TMP を余計に呼ばないよう、luci が MLO の Wi-Fi を返したときだけ読む。
    mlo_host = _object(wlan.get("mlo")).get(WifiNetwork.host)
    if isinstance(mlo_host, dict):
        mlo = _object((await tmp.run(tmp.client.get_mlo_network)).get("mlo"))
        cast("dict[str, Any]", mlo_host).update(
            {field: mlo[field] for field in _TMP_ONLY_MLO_FIELDS if field in mlo}
        )
    return WirelessConfig.model_validate(wlan)


@router.post(
    "/wireless",
    tags=["wireless"],
    responses={404: {"description": "band の省略時に、まとめて切り替えるゲストが無い"}},
)
async def wireless_toggle(*, body: WlanBandToggle, tmp: TmpService) -> dict[str, Any]:
    """
    band 単位で Wi-Fi を ON / OFF する。接続中のクライアントは一時的に切断される。

    guest で band を省略すると、guest が別扱い (6 GHz など) でない band をまとめて切り替える。
    """
    settings = {"enable": body.enable}
    if body.band is None:
        bands = await tmp.run(tmp.client.set_guest_enable, enable=body.enable)
        if not bands:
            raise HTTPException(
                status_code=404, detail="No guest network found to toggle"
            )
        return {"updated": {band: {body.network: settings} for band in bands}}
    await tmp.run(
        tmp.client.set_wlan, band=body.band, network=body.network, settings=settings
    )
    return {"updated": {body.band: {body.network: settings}}}


@router.post("/wireless/config", tags=["wireless"])
async def wireless_config(
    *, body: WirelessConfigUpdate, tmp: TmpService
) -> dict[str, Any]:
    """
    band の 1 つの network の Wi-Fi 設定 (SSID / パスワード など) と、band の radio の設定
    (channel など。network によらず band 全体に効く) を変更する。

    ssid / password は平文で受け取り、サーバー側で base64 化してルーターへ送る。
    接続中のクライアントは一時的に切断される。
    """
    settings = body.settings.model_dump(exclude_none=True)
    result = await tmp.run(
        tmp.client.set_wlan, band=body.band, network=body.network, settings=settings
    )
    if "password" in settings:
        settings["password"] = "***"  # noqa: S105 - 応答に平文のパスワードを返さないための伏せ字
    return {"updated": {body.band: {body.network: settings}}, "result": result}


@router.get("/wireless/power", tags=["wireless"])
async def wireless_power(service: Service) -> WirelessPower:
    """電波の情報 (DFS 対応など)。"""
    raw = await service.run(service.client.get_wireless_power)
    return WirelessPower.model_validate(raw)


@router.get("/wireless/beamforming", tags=["wireless"])
async def wireless_beamforming(service: Service) -> dict[str, Any]:
    """beamforming の有効状態。"""
    return await service.run(service.client.get_beamforming)


@router.get("/wireless/operation-mode", tags=["wireless"])
async def wireless_operation_mode(service: Service) -> dict[str, Any]:
    """無線の動作モード (AP / router など)。"""
    return await service.run(service.client.get_operation_mode)


@router.get("/wireless/bridge", tags=["wireless"])
async def wireless_bridge(service: Service) -> dict[str, Any]:
    """ブリッジ / PLC の状態。"""
    return await service.run(service.client.get_bridge)


@router.get("/wireless/roaming", tags=["wireless"])
async def wireless_roaming(service: Service) -> dict[str, Any]:
    """802.11r 高速ローミングの有効状態。"""
    return await service.run(service.client.get_fast_roaming)


@router.get("/wireless/bandwidth", tags=["wireless"])
async def wireless_bandwidth(service: Service) -> dict[str, Any]:
    """160MHz 幅 (HT160) の有効状態。"""
    return await service.run(service.client.get_bandwidth)


@router.get("/device/mode", tags=["device"])
async def device_mode(service: Service) -> DeviceMode:
    """動作モード (region / workmode / sysmode)。"""
    raw = await service.run(service.client.get_mode)
    return DeviceMode.model_validate(raw)


@router.get("/device/time", tags=["device"])
async def device_time(service: Service) -> TimeSettings:
    """時刻・タイムゾーン設定。"""
    raw = await service.run(service.client.get_time_settings)
    return TimeSettings.model_validate(raw)


@router.get("/device/speedtest", tags=["device"])
async def device_speedtest(service: Service) -> SpeedTest:
    """直近のスピードテスト結果 (計測は行わない)。"""
    raw = await service.run(service.client.get_speedtest_result)
    return SpeedTest.model_validate(raw)


@router.post("/device/speedtest", tags=["device"], status_code=202)
async def device_speedtest_start(service: Service) -> None:
    """
    スピードテストを始める。1 分ほど回線の帯域を使う。

    ルーターは測定を始めなくても成功を返すので、測れたかは GET の last_speed_test_time が変わったかで確かめる。
    測定に使うサーバーの設定は、自動の選択に変わる。
    """
    await service.run(service.client.start_speedtest)


@router.get("/cloud/device-info", tags=["cloud"])
async def cloud_device_info(service: Service) -> CloudDeviceInfo:
    """クラウド連携情報 (model / role など)。"""
    raw = await service.run(service.client.get_cloud_device_info)
    return CloudDeviceInfo.model_validate(raw)


@router.get("/cloud/login-status", tags=["cloud"])
async def cloud_login_status(service: Service) -> dict[str, Any]:
    """TP-Link ID (クラウド) のログイン状態。"""
    return await service.run(service.client.get_cloud_login_status)


@router.get("/system/component-info", tags=["system"])
async def system_component_info(service: Service) -> dict[str, Any]:
    """ERP / 省電力などのコンポーネント情報。"""
    return await service.run(service.client.get_extra_component_info)


@router.get("/system/switch-list", tags=["system"])
async def system_switch_list(service: Service) -> dict[str, Any]:
    """UI の機能スイッチ。"""
    return await service.run(service.client.get_switch_list)


@router.get("/system/log-types", tags=["system"])
async def system_log_types(service: Service) -> Any:
    """エクスポート可能なログ種別。"""
    return await service.run(service.client.get_log_types)


@router.post("/system/log", tags=["system"])
async def system_log(*, body: SystemLogRequest, service: Service) -> dict[str, Any]:
    """
    システムログを 1 ページ分取得する。応答の totalNum は、limit での総ページ数。

    ルーターにログのスナップショットを作らせてから読むので、GET ではなく POST にする
    (GET は別のサイトのページからも送れ、状態を変える要求を拒む Origin の照合の対象外)。
    """
    return await service.run(
        service.client.get_system_log,
        level=body.level,
        index=body.index,
        limit=body.limit,
    )


@router.get("/system/firmware", tags=["system"])
async def system_firmware(service: Service) -> list[FirmwareStatus]:
    """各ノードにファームウェア更新があるかを TP-Link cloud に問い合わせる (数秒かかる)。"""
    raw = await service.run(service.client.check_firmware)
    return [FirmwareStatus.model_validate(f) for f in raw]


@router.post(
    "/reboot",
    tags=["system"],
    responses={
        400: {"description": "confirm が false"},
        404: {"description": "再起動できる Deco が見つからない"},
    },
)
async def reboot(*, body: RebootRequest, service: Service) -> dict[str, Any]:
    """Deco を再起動する。macs 省略時は全ノード。"""
    if not body.confirm:
        raise HTTPException(
            status_code=400, detail="Set confirm=true to reboot the Deco units"
        )
    macs = body.macs
    if macs is None or not macs:
        decos = await service.run(service.client.get_device_list)
        found = [d.get("mac") for d in decos]
        # 型の違う値 (0 など) を無い MAC と同じに扱って黙って対象から外さないよう、絞り込む前に確かめる。
        if not all(mac is None or isinstance(mac, str) for mac in found):
            raise DecoError(
                "Deco returned a device list with a MAC that is not a string"
            )
        macs = [mac for mac in found if mac]
    if not macs:
        raise HTTPException(status_code=404, detail="No Deco units found to reboot")
    await service.run(service.client.reboot, macs)
    return {"rebooting": macs}


@router.post("/raw", tags=["raw"])
async def raw(*, body: RawRequest, service: Service) -> dict[str, Any]:
    """
    任意の Deco エンドポイントを呼び、復号した envelope をそのまま返す。

    write 系の operation はルーター設定を変更できるので注意。
    """
    return await service.run(
        service.client.raw, body.path, operation=body.operation, params=body.params
    )


def _require_confirm(body: DestructiveOperationRequest) -> None:
    if not body.confirm:
        raise HTTPException(
            status_code=400, detail="Set confirm=true to run this operation"
        )


_CONFIRM_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {"description": "confirm が false"}
}
_TMP_RESPONSES: dict[int | str, dict[str, Any]] = {
    413: {"description": "params が TMP の 1 packet に収まらない"}
}


def _add_luci_route(entry: LuciOperation) -> None:
    """luci の 1 操作を `POST /api/luci/<module>/<form>/<operation>` として登録する。"""

    async def call(*, body: OperationRequest | None = None, service: Service) -> Any:
        params = body.params if body is not None else None
        return await service.run(
            service.client.request,
            entry.path,
            operation=entry.operation,
            params=params,
        )

    async def call_destructive(
        *, body: DestructiveOperationRequest, service: Service
    ) -> Any:
        _require_confirm(body)
        return await call(body=body, service=service)

    destructive = entry.effect is Effect.DESTRUCTIVE
    module = entry.module.removeprefix("admin/")
    router.add_api_route(
        f"/luci/{module}/{entry.form}/{entry.operation}",
        call_destructive if destructive else call,
        methods=["POST"],
        name=f"luci_{module}_{entry.form}_{entry.operation}",
        summary=f"{entry.path} の {entry.operation}",
        tags=[f"luci: {module}"],
        responses=_CONFIRM_RESPONSES if destructive else None,
        openapi_extra={
            "x-deco-luci-path": entry.path,
            "x-deco-operation": entry.operation,
            "x-deco-destructive": destructive,
            "x-deco-read-only": entry.effect is Effect.READ_ONLY,
        },
    )


def _add_tmp_route(entry: TmpOperation) -> None:
    """TMP の 1 操作を `POST /api/app/<controller>/<form>/<operation>` として登録する。"""

    async def call(*, body: OperationRequest | None = None, tmp: TmpService) -> Any:
        params = body.params if body is not None else None
        return await tmp.run(tmp.client.call, entry.opcode, params=params)

    async def call_destructive(
        *, body: DestructiveOperationRequest, tmp: TmpService
    ) -> Any:
        _require_confirm(body)
        return await call(body=body, tmp=tmp)

    destructive = entry.effect is Effect.DESTRUCTIVE
    router.add_api_route(
        f"/app/{entry.controller}/{entry.form}/{entry.operation}",
        call_destructive if destructive else call,
        methods=["POST"],
        name=f"app_{entry.controller}_{entry.form}_{entry.operation}",
        summary=f"opcode {entry.opcode:#06x} ({entry.form} の {entry.operation})",
        tags=[f"app: {entry.controller}"],
        responses=_TMP_RESPONSES | (_CONFIRM_RESPONSES if destructive else {}),
        openapi_extra={
            "x-deco-tmp-opcode": entry.opcode,
            "x-deco-operation": entry.operation,
            "x-deco-destructive": destructive,
            "x-deco-read-only": entry.effect is Effect.READ_ONLY,
        },
    )


for _luci_entry in LUCI_OPERATIONS:
    _add_luci_route(_luci_entry)
for _tmp_entry in TMP_OPERATIONS:
    _add_tmp_route(_tmp_entry)
