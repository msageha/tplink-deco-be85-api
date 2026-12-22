"""API の request / response モデル。"""

import json
from enum import StrEnum
from typing import Any, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class WifiBand(StrEnum):
    band2_4 = "band2_4"
    band5_1 = "band5_1"
    band6 = "band6"


class WifiNetwork(StrEnum):
    host = "host"
    guest = "guest"


class Operation(StrEnum):
    """Deco エンドポイントが受け付ける operation。"""

    read = "read"
    write = "write"
    load = "load"
    list = "list"
    get = "get"
    set = "set"
    add = "add"
    edit = "edit"
    remove = "remove"
    operate = "operate"
    check = "check"
    build = "build"


class _RouterResponse(BaseModel):
    """ルーター応答のモデル。ファームウェア差で増える未知フィールドも捨てずに返す。"""

    model_config = ConfigDict(extra="allow")


class DecoNode(_RouterResponse):
    mac: str | None = Field(
        default=None, description="ノードの MAC アドレス (reboot の指定に使う)"
    )
    role: str | None = Field(default=None, description="master / slave")
    device_model: str | None = Field(default=None, description="機種名 (例: BE85)")
    device_type: str | None = Field(default=None, description="機器種別")
    hardware_ver: str | None = Field(default=None, description="ハードウェアバージョン")
    software_ver: str | None = Field(
        default=None, description="ファームウェアバージョン"
    )
    device_ip: str | None = Field(default=None, description="ノードの LAN IP")
    nickname: str | None = Field(
        default=None, description="設置場所の名前 (平文にデコード済み)"
    )
    group_status: str | None = Field(
        default=None, description="メッシュへの参加状態 (例: connected)"
    )
    online: bool | None = Field(
        default=None,
        description="メッシュにつながっているか (group_status が connected か。group_status が無ければ null)",
    )
    inet_status: str | None = Field(
        default=None, description="ノードから見たインターネット到達性"
    )

    @model_validator(mode="before")
    @classmethod
    def _online_from_group_status(cls, data: Any) -> Any:
        # ルーターの device_list はノードの online を持たず、メッシュへの参加状態で表す。
        # computed_field にしないのは、extra="allow" でルーターの同名のキーが残ると、
        # 応答の JSON に online が重複して出るため。
        if not isinstance(data, dict):
            return data
        status = data.get("group_status")
        return data | {"online": None if status is None else status == "connected"}


class ClientDevice(_RouterResponse):
    mac: str | None = Field(default=None, description="MAC アドレス")
    ip: str | None = Field(default=None, description="IP アドレス")
    name: str | None = Field(
        default=None, description="クライアント名 (平文にデコード済み)"
    )
    online: bool | None = Field(default=None, description="オンラインか")
    interface: str | None = Field(default=None, description="接続インターフェース")
    connection_type: str | None = Field(
        default=None, description="接続種別 (例: band5)"
    )
    wire_type: str | None = Field(default=None, description="有線 / 無線")
    client_type: str | None = Field(
        default=None, description="ルーターが判定した機器カテゴリ"
    )
    down_speed: int | None = Field(default=None, description="下り速度")
    up_speed: int | None = Field(default=None, description="上り速度")
    access_host: bool | None = Field(
        default=None, description="ルーターへのアクセス許可"
    )


class Performance(_RouterResponse):
    cpu_usage: float | None = Field(
        default=None, allow_inf_nan=False, description="CPU 使用率"
    )
    mem_usage: float | None = Field(
        default=None, allow_inf_nan=False, description="メモリ使用率"
    )


class DeviceMode(_RouterResponse):
    region: Any = Field(
        default=None, description='地域。文字列または {"device": "JP"} のような dict'
    )
    workmode: str | None = Field(default=None, description="動作モード")
    sysmode: str | None = Field(default=None, description="システムモード")


class TimeSettings(_RouterResponse):
    time: str | None = Field(default=None, description="現在時刻")
    date: str | None = Field(default=None, description="現在日付")
    timezone: str | None = Field(default=None, description="タイムゾーン")
    tz_region: str | None = Field(default=None, description="タイムゾーンの地域")
    continent: str | None = Field(default=None, description="大陸")
    dst_status: Any = Field(default=None, description="夏時間の状態")


class MacClone(_RouterResponse):
    enable: Any = Field(default=None, description="MAC クローンの有効状態")


class WirelessPower(_RouterResponse):
    support_dfs: bool | None = Field(default=None, description="DFS 対応か")


class SpeedTest(_RouterResponse):
    down_speed: int | None = Field(
        default=None, description="下り速度 (ルーター報告値)"
    )
    up_speed: int | None = Field(default=None, description="上り速度 (ルーター報告値)")
    last_speed_test_time: int | None = Field(
        default=None, description="最後に計測した Unix 時刻"
    )
    ever_tested: bool | None = Field(default=None, description="一度でも計測したか")
    status: str | None = Field(default=None, description="計測状態 (例: idle)")


class FirmwareStatus(_RouterResponse):
    mac: str | None = Field(default=None, description="ノードの MAC アドレス")
    device_model: str | None = Field(default=None, description="機種名 (例: BE85)")
    software_ver: str | None = Field(
        default=None, description="現在のファームウェアバージョン"
    )
    new_version: str | None = Field(
        default=None, description="最新のファームウェアバージョン (平文にデコード済み)"
    )
    need_to_upgrade: bool | None = Field(default=None, description="更新があるか")
    need_force_upgrade: bool | None = Field(
        default=None, description="強制更新の対象か"
    )
    release_date: str | None = Field(default=None, description="最新版のリリース日")


class CloudDeviceInfo(_RouterResponse):
    cloudUserName: str | None = Field(default=None, description="紐付いた TP-Link ID")  # noqa: N815 - ルーター定義の JSON キー
    role: int | None = Field(default=None, description="クラウド上の役割")
    model: str | None = Field(default=None, description="機種名")


class WifiNetworkConfig(_RouterResponse):
    """1 つの Wi-Fi (band と host / guest の組など) の設定。"""

    enable: bool | None = Field(default=None, description="Wi-Fi が有効か")
    ssid: str | None = Field(
        default=None, description="SSID (平文)。UTF-8 として読めない値は null"
    )
    password: str | None = Field(
        default=None, description="パスワード (平文)。UTF-8 として読めない値は null"
    )
    enable_hide_ssid: bool | None = Field(default=None, description="SSID を隠すか")
    encryption_mode: str | None = Field(
        default=None, description="暗号化方式 (例: wpa2・wpa3・owe・wpa2+wpa)"
    )
    enable_wpa3: bool | None = Field(default=None, description="WPA3 を使うか")
    host_isolation: bool | None = Field(
        default=None,
        description="ゲストの端末から通常のネットワークの端末への通信を遮断するか (band の guest のみ)",
    )


class WifiBandConfig(_RouterResponse):
    """band (または MLO・IoT) ごとの Wi-Fi の設定。"""

    host: WifiNetworkConfig | None = Field(default=None, description="通常の Wi-Fi")
    guest: WifiNetworkConfig | None = Field(default=None, description="ゲスト Wi-Fi")

    @field_validator("host", "guest", mode="before")
    @classmethod
    def _empty_table_as_none(cls, value: Any) -> Any:
        # ルーターは空の Lua テーブルを [] で返す。
        return None if value == [] else value


class WirelessConfig(_RouterResponse):
    """Wi-Fi の設定 (band ごとの host / guest と、MLO・IoT の Wi-Fi)。"""

    band2_4: WifiBandConfig | None = Field(default=None, description="2.4 GHz")
    band5_1: WifiBandConfig | None = Field(default=None, description="5 GHz")
    band6: WifiBandConfig | None = Field(default=None, description="6 GHz")
    mlo: WifiBandConfig | None = Field(
        default=None, description="複数の band をまとめて使う MLO の Wi-Fi"
    )
    iot: WifiBandConfig | None = Field(default=None, description="IoT 機器用の Wi-Fi")

    @field_validator("band2_4", "band5_1", "band6", "mlo", "iot", mode="before")
    @classmethod
    def _empty_table_as_none(cls, value: Any) -> Any:
        # ルーターは空の Lua テーブルを [] で返す。
        return None if value == [] else value


class DashboardSummary(BaseModel):
    internet_online: bool = Field(
        description="ルーターがインターネットにつながっていると判定しているか (IPv4 か IPv6 のどちらか)"
    )
    connection_type: str | None = Field(description="WAN の接続方式 (例: dhcp)")
    wan_ipv4: str | None = Field(description="WAN IPv4 アドレス")
    cpu_usage: float | None = Field(
        allow_inf_nan=False, description="メイン Deco の CPU 使用率"
    )
    mem_usage: float | None = Field(
        allow_inf_nan=False, description="メイン Deco のメモリ使用率"
    )
    deco_count: int = Field(description="Deco ノード数")
    online_clients: int = Field(description="オンラインのクライアント数")
    decos: list[DecoNode] = Field(description="Deco ノード一覧")


class _Request(BaseModel):
    """API への要求の本文。"""

    @model_validator(mode="before")
    @classmethod
    def _require_json_values(cls, data: Any) -> Any:
        # JSON の構文は孤立した surrogate (U+D800 など) や NaN も通すが、前者は UTF-8 で表せず、
        # 後者は JSON の値ではないので、ルーターへ送る前に拒否する。JSON の object でない本文は
        # モデルの検証に任せる。
        body: object = data
        if isinstance(body, dict):
            try:
                json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
            except ValueError as err:
                raise ValueError("request must contain only JSON values") from err
        return data


class WlanBandToggle(_Request):
    band: WifiBand | None = Field(
        default=None,
        description=(
            "対象バンド。network が guest のときだけ省略でき、省略すると guest が別扱い"
            " (BE85 の 6 GHz) でない band のゲストをまとめて切り替える"
        ),
    )
    network: WifiNetwork = Field(
        default=WifiNetwork.host, description="host (通常) / guest (ゲスト)"
    )
    enable: bool = Field(description="有効にするか")

    @model_validator(mode="after")
    def _require_band_for_host(self) -> Self:
        if self.band is None and self.network is not WifiNetwork.guest:
            raise ValueError("band is required unless network is guest")
        return self


class GuestBandwidthLimit(BaseModel):
    """ゲスト Wi-Fi の帯域制限。指定したフィールドだけを書き込む。"""

    model_config = ConfigDict(extra="forbid")

    enable: bool | None = Field(default=None, description="帯域を制限するか")
    downstream_bandwidth: int | None = Field(
        default=None,
        ge=0,
        description="下りの上限。`POST /api/app/wireless/wlan/read` の値と同じ単位",
    )
    upstream_bandwidth: int | None = Field(
        default=None,
        ge=0,
        description="上りの上限。`POST /api/app/wireless/wlan/read` の値と同じ単位",
    )

    @model_validator(mode="after")
    def _require_a_setting(self) -> Self:
        if not self.model_dump(exclude_none=True):
            raise ValueError(
                "bandwidth_limit must include at least one field to update"
            )
        return self


class WirelessSettings(BaseModel):
    """band と network の組 1 つ分の Wi-Fi 設定。指定したフィールドだけを書き込む。"""

    model_config = ConfigDict(extra="forbid")

    enable: bool | None = Field(default=None, description="Wi-Fi を有効にするか")
    ssid: str | None = Field(default=None, description="SSID (平文)")
    password: str | None = Field(default=None, description="パスワード (平文)")
    enable_hide_ssid: bool | None = Field(default=None, description="SSID を隠すか")
    channel: int | None = Field(
        default=None,
        description=(
            "チャンネル (0 は自動)。network によらず band 全体に効く。"
            "`GET /api/wireless` の channel は、自動のときも実際に使っているチャンネルを返す"
        ),
    )
    channel_width: str | None = Field(
        default=None,
        description="チャンネル幅 (例: HT80)。network によらず band 全体に効く",
    )
    mode: str | None = Field(
        default=None,
        description="無線モード (例: 11ac)。network によらず band 全体に効く",
    )
    encryption_mode: str | None = Field(
        default=None, description="暗号化方式 (例: wpa2・wpa3・owe)"
    )
    enable_wpa3: bool | None = Field(default=None, description="WPA3 を使うか")
    host_isolation: bool | None = Field(
        default=None,
        description="ゲストの端末から通常のネットワークの端末への通信を遮断するか (guest のみ)",
    )
    access_duration: int | None = Field(
        default=None,
        ge=-1,
        description=(
            "ゲスト Wi-Fi を有効にしておく期間。-1 は無期限、ほかの値は "
            "`POST /api/app/wireless/wlan/read` の値と同じ単位 (guest のみ)"
        ),
    )
    bandwidth_limit: GuestBandwidthLimit | None = Field(
        default=None, description="帯域制限 (guest のみ)"
    )


_GUEST_ONLY_SETTINGS = {"host_isolation", "access_duration", "bandwidth_limit"}


class WirelessConfigUpdate(_Request):
    band: WifiBand = Field(description="対象バンド")
    network: WifiNetwork = Field(
        default=WifiNetwork.host, description="host (通常) / guest (ゲスト)"
    )
    settings: WirelessSettings = Field(description="変更するフィールド (1 つ以上)")

    @model_validator(mode="after")
    def _validate_settings(self) -> Self:
        given = self.settings.model_dump(exclude_none=True)
        if not given:
            raise ValueError("settings must include at least one field to update")
        guest_only = sorted(given.keys() & _GUEST_ONLY_SETTINGS)
        if guest_only and self.network is not WifiNetwork.guest:
            raise ValueError(f"{', '.join(guest_only)} can be set only for guest")
        return self


class RebootRequest(_Request):
    # 破壊的な操作の確認なので、"true" や 1 を true とみなす型変換を受け付けない。
    confirm: bool = Field(
        strict=True, description="誤操作防止。JSON の true のときだけ再起動する"
    )
    macs: list[str] | None = Field(
        default=None,
        description="再起動するノードの MAC。省略・null・空の配列なら全ノード",
    )


class SystemLogRequest(_Request):
    level: int = Field(
        default=8,
        ge=1,
        le=8,
        description="/system/log-types の value (1 ALERT 〜 7 DEBUG、8 ALL)。その重要度までのログを含む",
    )
    index: int = Field(default=0, ge=0, description="0 始まりのページ番号")
    limit: int = Field(default=100, ge=1, description="1 ページの件数")


class RawRequest(_Request):
    """任意の Deco エンドポイントへのパススルー。"""

    path: str = Field(
        pattern=r"^[A-Za-z0-9_]+(/[A-Za-z0-9_]+)*(\?form=[A-Za-z0-9_]+)?$",
        description="Deco API の相対パス (例: admin/network?form=internet)。英数字と _、区切りの / と 1 つの ?form= のみ",
        examples=["admin/network?form=internet", "admin/device?form=mode"],
    )
    operation: Operation = Field(
        default=Operation.read, description="ルーターへ渡す operation"
    )
    params: dict[str, Any] | None = Field(
        default=None, description="ルーターへそのまま渡す params"
    )

    @field_validator("path", mode="before")
    @classmethod
    def _strip_leading_slash(cls, value: Any) -> Any:
        return value.strip().lstrip("/") if isinstance(value, str) else value


class OperationRequest(_Request):
    """luci form・TMP opcode の 1 操作の要求。"""

    params: dict[str, Any] | None = Field(
        default=None, description="ルーターへそのまま渡す params。省略すると送らない"
    )


class DestructiveOperationRequest(OperationRequest):
    """再起動・初期化・ファームウェアの更新など、ネットワークを止めるか元に戻せない操作の要求。"""

    # 破壊的な操作の確認なので、"true" や 1 を true とみなす型変換を受け付けない。
    confirm: bool = Field(
        strict=True, description="誤操作防止。JSON の true のときだけ実行する"
    )
