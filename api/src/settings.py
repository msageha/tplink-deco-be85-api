from pydantic import Field, HttpUrl
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # 必須の値が欠けたときの validation エラーには入力値の一覧が付き、PASSWORD がログに平文で出るので隠す。
    model_config = SettingsConfigDict(hide_input_in_errors=True)

    # password と tplink_email が空のまま起動すると、呼び出しのたびに失敗する認証を送り、
    # ルーターの失敗回数の上限を消費するので、空の値は拒否する。
    password: str = Field(
        min_length=1, description="Deco の管理パスワード (TP-Link ID のパスワード)"
    )
    deco_host: str = Field(description="Deco の URL")
    tplink_email: str = Field(
        min_length=1,
        description="Deco のオーナーの TP-Link ID の email。Deco アプリと同じ TMP の接続の認証に使う",
    )
    account: str = Field(
        default="admin", description="署名 hash に使うローカル管理アカウント名"
    )
    verify_ssl: bool = Field(default=False, description="HTTPS 時に証明書を検証するか")
    timeout: int = Field(
        default=30,
        description="ルーター・Prometheus・Loki への HTTP・TMP のタイムアウト (秒)",
    )
    tmp_port: int = Field(
        default=30001,
        ge=1,
        le=65535,
        description="Deco の TMP (TPAP) の TLS の port。port forward などで別の port から届くときに変える",
    )
    prometheus_url: HttpUrl | None = Field(
        default=None,
        description=(
            "推移グラフの値を読む Prometheus (同じ HTTP API を持つものを含む) の URL "
            "(例: http://prometheus:9090)。この API の /api/metrics を scrape している"
            "ものを指す。未設定なら推移グラフを出さない"
        ),
    )
    loki_url: HttpUrl | None = Field(
        default=None,
        description=(
            "Deco のシステムログを送る Loki の URL (例: http://loki:3100)。"
            "未設定ならログを送らない"
        ),
    )
    log_shipping_interval: int = Field(
        default=60,
        gt=0,
        description=(
            "LOKI_URL へ Deco のシステムログを送る間隔 (秒)。Deco は直近の分しか持たないので、"
            "ログが多いときは短くする"
        ),
    )
    speedtest_interval: int | None = Field(
        default=None,
        gt=0,
        description=(
            "前回の測定から、次に Deco に回線のスピードテストをさせるまでの間隔 (秒。例: 1 日 1 回なら 86400)。"
            "測るたびに回線の帯域を使う。未設定なら定期には測らない"
        ),
    )


# 必須の password・deco_host・tplink_email は環境変数から読む。
settings = Settings()
