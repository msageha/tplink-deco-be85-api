# Deco BE85 API

[![CI](https://github.com/msageha/tplink-deco-be85-api/actions/workflows/ci.yaml/badge.svg?event=pull_request)](https://github.com/msageha/tplink-deco-be85-api/actions/workflows/ci.yaml)

TP-Link Deco BE85 のローカル Web API (Deco アプリが内部で叩いている API) を
FastAPI + Pydantic でラップした REST サーバーです。ステータス取得や Wi-Fi の
ON/OFF などをローカルネットワークから操作できます。同じサーバーが、これらの操作をブラウザから行う web UI も配信します。

## セットアップ

このリポジトリは [mise](https://mise.jdx.dev/) の利用を前提としています。

```bash
mise trust    # 初回のみ: このディレクトリの mise.toml を信頼する
mise install  # ツールをインストールし、uv sync・pnpm install と git hooks のセットアップを行う
```

`mise install` を実行すると `[hooks] postinstall` により `uv sync --locked --project api` (依存関係を `api/.venv` に入れる)、
`pnpm --dir web install --frozen-lockfile` (web UI の依存を `web/node_modules` に入れる) と
`prek install` (`.git/hooks/pre-commit`・`.git/hooks/commit-msg`・`.git/hooks/pre-push` の登録。CI では行わない) が自動実行されます。
`.pre-commit-config.yaml` の hook 構成が変わったあとの既存 clone では `mise exec -- prek install` を再実行してください。

以前 `uv run pre-commit install` で hook を登録していた clone では、`mise exec -- prek install --force` で
旧 hook を置き換えてください。置き換えないと prek が旧 hook (`.git/hooks/pre-commit.legacy`) も実行し、
`uv sync` で削除された pre-commit package を呼んで commit が失敗します。

Deco の管理パスワード (TP-Link ID のパスワード) と、Deco のオーナーの TP-Link ID の email は
[fnox](https://fnox.jdx.dev/) で age 暗号化し、`fnox.toml` の `PASSWORD` と `TPLINK_EMAIL` に保存しています。
`mise run dev` / `mise run run-image` は `fnox exec` で復号した値を同名の環境変数としてアプリに渡し、
復号できなければ起動しません。email は Deco アプリと同じ経路 (TMP。[docs/protocol.md](docs/protocol.md)) の SPAKE2+ 認証に使います。
`fnox.toml` に `TPLINK_EMAIL` が無い checkout では、次の手順で登録するまで `mise run dev` / `mise run run-image` は
起動しません。

復号に使う age の秘密鍵は、リポジトリ管理者の 1Password (`Private` vault の `age-identity`) から
[1Password CLI](https://developer.1password.com/docs/cli/) (`op`) で読みます。`op` をインストールしてサインインしておいてください。
復号のたびに 1Password の承認 (Touch ID 等) を求められることがあります。

値を登録・変更するときは、リポジトリ管理者が次のコマンドを実行します (入力は表示されません)。`-c ./fnox.toml` は
`fnox.local.toml` を読まずに `fnox.toml` の鍵で暗号化させるために付けます。`fnox.toml` には既定の provider が無く、
`--provider age` を付けずに新しいキーを登録すると、値が平文で保存されます。

```bash
mise exec -- fnox -c ./fnox.toml set PASSWORD --provider age
mise exec -- fnox -c ./fnox.toml set TPLINK_EMAIL --provider age
```

`fnox.toml` の暗号文はリポジトリ管理者の鍵でしか復号できません。ほかの環境では、git 管理外の `fnox.local.toml` に
自分の age の公開鍵と秘密鍵の場所を書き、そこへ `PASSWORD` と `TPLINK_EMAIL` を登録します。`fnox.local.toml` の値は `fnox.toml` より優先されます。

```bash
mkdir -p ~/.config/fnox
mise x age -- age-keygen -o ~/.config/fnox/deco.txt   # 表示された公開鍵 (age1...) を下の recipients に書く
cat > fnox.local.toml <<'TOML'
[providers.age]
type = "age"
recipients = ["<age-keygen が表示した公開鍵>"]
key_file = "~/.config/fnox/deco.txt"
TOML
mise exec -- fnox -c ./fnox.local.toml set PASSWORD --provider age
mise exec -- fnox -c ./fnox.local.toml set TPLINK_EMAIL --provider age
```

接続先の Deco の URL (`DECO_HOST`) は `mise.toml` の `[env]` で設定します。

Web API (luci) のログインは相手が本物の Deco かを確かめず、Deco の証明書は自己署名なので CA でも確かめられません。
そのため、ルーターとの間に入った相手に管理パスワードを取られえます。これを防ぐには、Deco の HTTPS の証明書の
SHA-256 fingerprint を環境変数 `DECO_CERT_SHA256` に設定します。設定すると、違う証明書の相手には接続しません。

ただし、BE85 は再起動や LAN の IP アドレスの変更のたびに証明書と鍵を作り直します。`DECO_CERT_SHA256` を設定していると、
新しい fingerprint に設定し直してサーバーを起動し直すまで、luci を使う API は 504 を返します。

fingerprint は次のコマンド (IP アドレスは Deco のもの) で読み、出力の `=` より後ろを設定します。間に入った相手の証明書を
登録しないよう、Deco に有線か Deco の Wi-Fi で直接つないだ、信頼できる端末で読みます。

```bash
openssl s_client -connect 172.16.1.1:443 </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256
```

Deco アプリと同じ経路 (TMP) の認証は SPAKE2+ (PAKE) で、正しいパスワードの verifier を持たない接続先はセッションを
確立できず、パスワードも渡らないので、接続先の鍵の登録は要りません。ほかの設定値にはアプリ側に既定値があり、
変えるときだけ環境変数で渡します (空の値は未設定として扱います)。

| 変数                    | 既定値  | 説明                                                                                           |
| ----------------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `ACCOUNT`               | `admin` | 署名 hash に使うローカル管理アカウント名                                                       |
| `DECO_CERT_SHA256`      | なし    | Deco の HTTPS の証明書の SHA-256 fingerprint (`:` 区切りも可)。`DECO_HOST` が https のときだけ |
| `VERIFY_SSL`            | `false` | HTTPS 時に証明書を CA で検証するか。`DECO_CERT_SHA256` を設定したときは使わない                |
| `ALLOWED_HOSTS`         | なし    | localhost・127.0.0.1 のほかに受け付ける `Host` のホスト名 (`,` 区切り、port を除く)            |
| `TIMEOUT`               | `30`    | ルーター・Prometheus・Loki への通信のタイムアウト (秒)                                         |
| `TMP_PORT`              | `30001` | Deco の TMP (TPAP) の TLS の port                                                              |
| `PROMETHEUS_URL`        | なし    | 推移を読む Prometheus の URL (例: `http://prometheus:9090`)。「[推移](#推移)」を参照           |
| `LOKI_URL`              | なし    | システムログを送る Loki の URL (例: `http://loki:3100`)。「[ログ](#ログ)」を参照               |
| `LOG_SHIPPING_INTERVAL` | `60`    | `LOKI_URL` へログを送る間隔 (秒)                                                               |
| `SPEEDTEST_INTERVAL`    | なし    | スピードテストを測る間隔 (秒)。「[スピードテストの定期実行](#スピードテストの定期実行)」を参照 |

## 起動

```bash
mise run dev   # PASSWORD と TPLINK_EMAIL を fnox で復号し、uvicorn を --reload 付きで起動する
```

- web UI: http://127.0.0.1:8000/ (`/static/` へ redirect)。`mise run build-web` で `web/` をビルドしてから開きます (後述)。
- Swagger UI: http://127.0.0.1:8000/docs 。web UI と同じく、`mise run build-web` でビルドしてから開きます。
- ルーターへのログインは遅延 (最初の API 呼び出し時)。401/403 やログイン画面 (非 JSON)、暗号文の空な
  `{"data": ""}` (Deco の管理画面などほかのクライアントのログインでセッションが無効になったとき) が
  返ったら、自動で再ログインして 1 回だけ再送します。
- TMP の TLS セッションも、TMP を使う最初の呼び出し (`/api/app/...` と Wi-Fi の読み書き) で張り、使い回します。
  切れていたら次の呼び出しで張り直します。
- luci と TMP のクライアントはセッション状態を持つため、それぞれのリクエストはサーバー側の lock で直列化されます。
- `/api/` の応答には `Cache-Control: no-store` を付け、ブラウザや途中の中継に保存させません (Wi-Fi などのパスワードを含みうるため)。

### web UI

`web/` の Astro + React のページをビルドし、API が `/static/` で配信します。API に認証は無いので、web UI も
API と同じく、ネットワークの中の誰でも使えます。スマホでは画面下部のタブでページを切り替え、一覧はカードで表示します。配色は OS のダークモードの設定に従います。
画面の言葉は詳しくない人にも分かる表現にし、IP アドレスなどの技術的な情報と失敗の詳しい内容は「詳しい情報」「詳しい内容」に折りたたんでいます。

| ページ       | 内容                                                                                                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ホーム       | インターネットの接続状態、ルーターの負荷 (CPU / メモリ)、Deco ごとの状態、回線の速度の測定、通信量などの推移のグラフ (「[推移](#推移)」の設定をしたとき)                                                                                           |
| 機器の一覧   | 接続中と、接続を禁止した (ブロックした) 機器の一覧 (検索・接続中だけの絞り込み・今の速さと速い順の並べ替え)、接続の禁止と解除、IP アドレスの固定 (DHCP の予約) の追加・変更・削除                                                                  |
| Wi-Fi        | 帯域・MLO・家族用 / ゲストごとの状態、パスワードの表示・コピー、接続用の QR コード、帯域と MLO のオン・オフと名前・パスワードの変更、MLO が使う帯域、ゲスト Wi-Fi の期間・家の機器との遮断・速さの上限、WPS での接続                               |
| ネットワーク | ポート開放の一覧・追加・削除、UPnP のオン・オフ、ダイナミック DNS の状態、通信の優先 (QoS) のオン・オフと優先する通信、DNS と IP アドレスの割り当て (DHCP)・暗号化した DNS の表示                                                                  |
| メンテナンス | Deco の再起動 (全体・ノードごと)、ソフトウェア (ファームウェア) の更新の確認と実行、自動更新の設定、LED の点け方、動作の記録 (ログ)                                                                                                                |
| 上級者向け   | `/openapi.json` に載った全 endpoint (luci・TMP の operation と `/api/raw` を含む) を機能ごとに表示。開くと今の値を読み、read / get と対になる write / set があれば値を編集して変えた項目だけを書き込む。ほかの操作は schema から作った入力欄で実行 |

ホーム・機器の一覧・Wi-Fi・メンテナンスの Deco の一覧は、ページを開いている間 1 分ごとに読み直します (タブが隠れている間は止め、
戻ったときに古ければすぐ読み直します)。読み直しの間も前の値を表示し続けるので、編集中の入力は消えません。
システムログは開いたときとページ送り・「更新」のときだけ読み (読むたびにルーターにログの書き出しをさせるため)、
ファームウェアの更新は「更新を確認」を押したときだけ確かめます (TP-Link cloud に問い合わせるため)。

パスワードのコピーは、HTTPS か localhost で開いたページではクリップボードに写します。LAN の IP に http でつないだ
ページではブラウザがクリップボードへの書き込みを許さないので、パスワードを表示して選択し、⌘C / Ctrl+C を案内します。

実機の設定を変える操作は、何が変わるかを確認のダイアログで示してから送ります。`confirm: true` を求める操作
(再起動・初期化など) は、ダイアログで承認したときだけ `confirm: true` を付けます。

```bash
mise run build-web   # web/ をビルドし、api/src/api/static/ に置く (mise run dev の API がそのまま配信する)
mise run dev-web     # astro dev (http://127.0.0.1:4321/static/)。/api と /openapi.json は mise run dev の API へ proxy する
```

### Docker

```bash
mise run build-image   # docker build -t deco-be85-api:latest .
mise run check-image   # build し、ダミーの設定・read-only で起動して /api/health と web UI が応答するのを確かめる (CI の image job と同じ)
mise run run-image     # build し、PASSWORD と TPLINK_EMAIL を fnox で復号し、環境変数を渡して docker run する
```

ランナーは shell やパッケージマネージャを持たない distroless (`gcr.io/distroless/cc-debian13:nonroot`) です。
distroless には Python 3.14 のイメージが無いので、ビルダで uv が配布する Python を入れ、実行時に使わないファイル
(tcl/tk・pip・ヘッダ等) を除いてからランナーへ写します。web UI は `mise.lock` の node・pnpm を mise で入れた stage でビルドし、ランナーの
`/app/src/api/static/` へ写します。
ルーターとのセッションを使う呼び出しの直列化はプロセスの中でしか効かないので、uvicorn は worker 1 つで起動します (`WEB_CONCURRENCY` で増やせません)。

- UID 65532 の非 root で動きます。root filesystem を read-only にし、capability をすべて外しても動くので、
  `mise run run-image` はその設定 (`--read-only --cap-drop ALL --security-opt no-new-privileges`) で起動します。
  docker compose では `read_only: true`・`cap_drop: [ALL]`・`security_opt: [no-new-privileges:true]` が同じ設定です。
- shell が無いので、`docker exec <container> sh` では入れず、shell を前提にしたコマンド (compose の healthcheck の
  `CMD-SHELL`、`command` の中のパイプや変数展開等) も動きません。compose の `healthcheck.test` は exec 形式で Python を呼びます
  (例: `["CMD", "python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health')"]`)。
  中を調べるときは `docker run --rm --entrypoint python deco-be85-api:latest -c '<code>'` で起動します。
- `PASSWORD`・`TPLINK_EMAIL`・`DECO_HOST` はイメージに含めず、実行時に環境変数で渡します。mise を
  使わずに起動する場合 (docker compose 等) は、この 3 つを直接渡せば fnox は要りません。
- ほかの機器やコンテナから使うときは、そこから呼ぶときのホスト名 (reverse proxy の公開名・コンテナ名・ホストの IP
  アドレス等) を `ALLOWED_HOSTS` に設定します。設定していない名前の要求は 400 で断ります (「[注意](#注意)」)。
- `DECO_HOST` は https の URL にします。`DECO_CERT_SHA256` で証明書を固定するかは「セットアップ」を参照してください。

## 記録

このサーバーは状態の記録を持ちません。通信量などの数値は Prometheus に、システムログは Loki に記録させます。どちらも任意で、設定しなければほかの機能はそのまま使えます。

記録には家の機器の情報が残ります。端末の名前と MAC アドレスは Prometheus のラベルとして、Deco のシステムログ (端末の名前・MAC アドレス・IP アドレスを含みうる) は Loki に、それぞれの保持期間のあいだ残ります。`PROMETHEUS_URL`・`LOKI_URL` に認証情報を入れるときは、平文で流れないよう https の URL にしてください。

```mermaid
flowchart LR
    prometheus["Prometheus"] -- "GET /api/metrics (scrape)" --> server["このサーバー"]
    server -- "GET /api/v1/query_range (推移)" --> prometheus
    browser["web UI"] -- "GET /api/history" --> server
    server -- "POST /loki/api/v1/push (ログ)" --> loki["Loki"]
    server -- "ログの読み取り・スピードテスト" --> deco["Deco"]
```

### 推移

`/api/metrics` が今の状態を Prometheus の text format で返すので、Prometheus にそれを scrape させ、その Prometheus の URL を `PROMETHEUS_URL` に設定すると、`/api/history` と web UI のホームがその記録から推移を読みます。`PROMETHEUS_URL` が無ければ `/api/history` は 404 を返し、web UI は推移を出しません。

```yaml
# Prometheus の scrape の設定の例。/api/metrics は Deco に 5 回問い合わせるので、数秒かかる
# このサーバーの ALLOWED_HOSTS に、targets のホスト名か IP アドレス (この例では 192.168.1.10) を入れておく
scrape_configs:
  - job_name: deco
    scrape_interval: 1m
    scrape_timeout: 30s
    metrics_path: /api/metrics
    static_configs:
      - targets: ["192.168.1.10:8000"] # このサーバー
```

| メトリクス                                           | 内容                                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `deco_internet_online`                               | インターネットにつながっているか (1 / 0。IPv4 か IPv6 のどちらかがつながっていれば 1)                                                |
| `deco_online_nodes`                                  | オンラインの Deco の台数                                                                                                             |
| `deco_online_clients`                                | オンラインの端末の台数                                                                                                               |
| `deco_cpu_usage_ratio`                               | Deco の CPU 使用率 (0〜1)                                                                                                            |
| `deco_memory_usage_ratio`                            | Deco のメモリ使用率 (0〜1)                                                                                                           |
| `deco_down_kbps`・`deco_up_kbps`                     | オンラインの端末の下り・上りの通信量の合計 (kbps。端末どうしの LAN 内の通信も含む)                                                   |
| `deco_client_down_kbps`・`deco_client_up_kbps`       | オンラインの端末ごとの下り・上りの通信量 (kbps)。ラベル `mac`・`name`                                                                |
| `deco_speedtest_down_kbps`・`deco_speedtest_up_kbps` | 直近のスピードテストで測った下り・上りの速度 (kbps)                                                                                  |
| `deco_speedtest_timestamp_seconds`                   | 直近のスピードテストを測った時刻 (UNIX 時刻)                                                                                         |
| `deco_scrape_success`                                | Deco への問い合わせごとに、読めたか (1 / 0)。ラベル `source` は `device_list`・`client_list`・`performance`・`internet`・`speedtest` |

Deco が値を返さなかったメトリクス (通信量の合計は、値を返さなかった端末があるとき) と、スピードテストの測っていない値は sample を出しません。Deco が一部の問い合わせにエラーか不正な応答を返したときは、その問い合わせから作るメトリクスだけを省き、`deco_scrape_success` のその `source` を 0 にします。Deco に接続できないとき・ログインできないとき・再ログインしたセッションも拒まれたときは、`/api/metrics` が 504 / 401 / 502 を返すので、その scrape は失敗します (Prometheus の `up` が 0 になる)。

`/api/history?range=24h` (`range` は `6h`・`24h`・`7d`・`30d`) は、上の表のメトリクスのうち、端末ごとの通信量・スピードテストの時刻・`deco_scrape_success` を除くものの推移を 360 点前後で返します。各点は、その時刻までの点の間隔 (5 分未満なら 5 分) の平均です。点は間隔の倍数の UNIX 時刻に置くので、Prometheus の記録が同じなら、過去の点の時刻と値は読み直しても変わりません。期間の終わり (`end`) は、今より最大で間隔 1 つ分 (`6h` で 1 分・`24h` で 4 分・`7d` で 28 分・`30d` で 2 時間) 前になります。scrape の間隔は 5 分以下にしてください (長いと、短い期間の推移が途切れます)。推移はメトリクスを名前だけで探し、job やラベルを区別せずに 1 本にまとめます (同じ時刻に複数の値があれば大きい方)。同じ Deco を job やラベルを変えて scrape し直しても記録がつながる一方、1 つの Prometheus で複数の Deco を記録すると区別できません。遡れる期間は Prometheus の保持期間までです。

### ログ

`LOKI_URL` を設定すると、`LOG_SHIPPING_INTERVAL` 秒ごとに Deco のシステムログ (全重要度) を読み、前回より新しい行を Loki の push API へ送ります。Deco は直近のログだけを持ち、古い行から消していくので、ログが多いと間隔より前の行が消えることがあります (送れなかった行は次の回に送りますが、それまでに消えた行は送れません)。

- 各行はラベル `service="deco"` と `level` (行の `daemon.err` の `err` などの重要度。読み取れない行は `unknown`) を付け、元の行のまま送ります。Loki 3.0 以降は既定で `service_name="deco"` も付けるので、どちらのラベルでも選べます。
- Deco は時刻をタイムゾーン無しで書くので、Deco に設定したタイムゾーン (`/api/device/time` の `timezone`) の時刻として解釈します。夏時間には対応しません。
- どの行まで送ったかは、時刻ではなく Deco が持つ行の順で判断するので、Deco の時計が戻った後の行も送ります。
- Deco は、新しい方の行が欠けたログを返すことがあります (「[システムログ](#システムログ-apisystemlog)」を参照)。送った行しか無ければ、その回は何も送らず、次の回に続きから送ります。
- 秒より細かい時刻が無いので、その秒の中での順番をナノ秒として足します。Loki は同じラベル・同じ時刻・同じ行を 1 つにまとめるので、サーバーの起動直後に Deco が持つ全部の行を送り直しても、普通は重複しません。
- 失敗した回はサーバーのログに残し、次の回にやり直します。ただし Loki が 400 で拒んだ行 (Loki が受け付ける範囲より古い行など) は、送り直しても受け付けられないので送り直しません。

次の場合は、行が重複するか、Loki に残らないことがあります。

- サーバーを再起動したとき: その前に古い行の一部が消えていた秒と、時計が戻った秒の行。
- 前回の最後と同じ内容の行の並びが、時計が戻るなどして繰り返され、どこまで送ったかを区別できないとき: 後から増えた行。
- 時計が 1 日を超えて戻ったとき: 前に送った行と同じ時刻・同じ内容の行。

### スピードテストの定期実行

`SPEEDTEST_INTERVAL` を設定すると、前回の測定からその秒数が経つたびに、Deco にスピードテストを始めさせます。結果は `/api/metrics` の `deco_speedtest_*` で記録します。測るたびに回線の帯域を 1 分ほど使うので、間隔は長めにしてください (例: 1 日 1 回なら `86400`)。

- 前回の測定は Deco が持つ時刻で判断するので、サーバーを再起動しても間隔は変わらず、Deco アプリなどで測った分も数えます。
- 一度も測っていないか、もう間隔が過ぎていれば、起動の直後に測ります。
- Deco の時計が進んでいると、次の測定はそのずれの分だけ遅くなります。ずれが間隔以上なら前回の測定時刻を使わず、起動のたびに測ります。
- Deco に接続できないなどで始められなかったときと、始めてから 5 分経っても新しい結果が無いときは、サーバーのログに残し、10 分後 (間隔がそれより短ければ間隔の後) にやり直します。
- 測定に使うサーバーは Deco が自動で選びます。Deco アプリでサーバーを選んでいても、測ると自動に戻ります。

## エンドポイント

| Method | Path                                       | 説明                                            |
| ------ | ------------------------------------------ | ----------------------------------------------- |
| GET    | `/api/health`                              | サーバー状態とログイン状況                      |
| POST   | `/api/login`                               | 明示ログイン                                    |
| POST   | `/api/logout`                              | ログアウト                                      |
| GET    | `/api/dashboard`                           | 概況 (回線 / CPU / メモリ / Deco 台数 / 接続数) |
| GET    | `/api/metrics`                             | 今の状態 (Prometheus の text format)            |
| GET    | `/api/history`                             | 状態の推移 (`PROMETHEUS_URL` から読む)          |
| GET    | `/api/devices`                             | Deco ユニット (メッシュノード) 一覧             |
| GET    | `/api/clients`                             | 接続クライアント一覧 (`?online_only=true`)      |
| GET    | `/api/clients/blocked`                     | ブロック中クライアント一覧                      |
| GET    | `/api/network/wan`                         | WAN IPv4 ステータス                             |
| GET    | `/api/network/internet`                    | インターネット接続情報 (IPv4 / IPv6)            |
| GET    | `/api/network/lan`                         | LAN / DHCP DNS / WAN IP                         |
| GET    | `/api/network/ipv6`                        | IPv6 有効状態                                   |
| GET    | `/api/network/performance`                 | CPU / メモリ使用率                              |
| GET    | `/api/network/mac-clone`                   | MAC クローン設定                                |
| GET    | `/api/network/wan-mode`                    | WAN ポートの動作モード                          |
| GET    | `/api/network/dhcp-dial`                   | WAN の DHCP 接続設定 (unicast)                  |
| GET    | `/api/network/igmp`                        | IGMP (マルチキャスト) 設定                      |
| GET    | `/api/network/fast-xmit`                   | fast xmit の有効状態                            |
| GET    | `/api/network/vlan`                        | VLAN (IPTV) 設定                                |
| GET    | `/api/network/ddns`                        | DDNS の有効状態とドメイン                       |
| GET    | `/api/wireless`                            | Wi-Fi 設定の取得                                |
| POST   | `/api/wireless`                            | バンド別 Wi-Fi の ON/OFF                        |
| POST   | `/api/wireless/config`                     | Wi-Fi 設定変更 (SSID / パスワード / enable 等)  |
| GET    | `/api/wireless/power`                      | 電波 (DFS サポート等)                           |
| GET    | `/api/wireless/beamforming`                | beamforming の有効状態                          |
| GET    | `/api/wireless/operation-mode`             | 無線の動作モード (AP / router)                  |
| GET    | `/api/wireless/bridge`                     | ブリッジ / PLC 状態                             |
| GET    | `/api/wireless/roaming`                    | 802.11r 高速ローミングの有効状態                |
| GET    | `/api/wireless/bandwidth`                  | 160MHz 幅 (HT160) の有効状態                    |
| GET    | `/api/device/mode`                         | 動作モード (region / workmode / sysmode)        |
| GET    | `/api/device/time`                         | 時刻・タイムゾーン設定                          |
| GET    | `/api/device/speedtest`                    | 直近のスピードテスト結果                        |
| POST   | `/api/device/speedtest`                    | スピードテストの開始 (結果は GET で読む)        |
| GET    | `/api/cloud/device-info`                   | クラウド連携情報 (model / role 等)              |
| GET    | `/api/cloud/login-status`                  | TP-Link ID のログイン状態                       |
| GET    | `/api/system/component-info`               | ERP / 省電力等のコンポーネント情報              |
| GET    | `/api/system/switch-list`                  | UI 機能スイッチ                                 |
| GET    | `/api/system/log-types`                    | ログ種別 (`/api/system/log` の `level`)         |
| POST   | `/api/system/log`                          | システムログ (`{"level", "index", "limit"}`)    |
| GET    | `/api/system/firmware`                     | ファームウェア更新の有無 (cloud に問い合わせ)   |
| POST   | `/api/reboot`                              | Deco の再起動 (`confirm=true` 必須)             |
| POST   | `/api/raw`                                 | 任意エンドポイントへの汎用パススルー            |
| POST   | `/api/luci/<module>/<form>/<operation>`    | luci の Web API の 1 操作 (後述)                |
| POST   | `/api/app/<controller>/<form>/<operation>` | Deco アプリの経路 (TMP) の 1 操作 (後述)        |

モデル (`DecoNode` 等) を定義している endpoint 以外は、ルーターの応答をそのまま返します
(フィールドはファームウェアで異なりうる)。モデル化した endpoint も主要フィールドだけを定義し、
未知のフィールドは保持して返します (`extra="allow"`)。

### エラー

| Status    | 意味                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| 400 / 422 | リクエスト検証エラー (`confirm` 無し、未知の `settings` フィールド等)。400 は、`Host` が `ALLOWED_HOSTS` に無いときにも返す |
| 404       | (`/api/history`) `PROMETHEUS_URL` が設定されていない                                                                        |
| 401       | ルーターへのログイン失敗 (`DecoAuthError`。TMP は email かパスワードの不一致)。下の説明を参照                               |
| 403       | ブラウザが別の origin のページから送った、状態を変えるリクエスト (`Origin` のホストとポートが `Host` と違う)                |
| 413       | `/api/app/...` の `params` や Wi-Fi の書き込みの設定が、TMP の 1 packet に収まらない                                        |
| 502       | ルーターがエラーや不正な応答を返した (`detail` と `error_code`)                                                             |
| 504       | ルーターに到達できないか、証明書が `DECO_CERT_SHA256` と違う (`DecoConnectionError`)                                        |

ルーターはログインの失敗の回数を制限するので、パスワードを拒否されたら、以後の要求・ログの送信・スピードテストの定期実行はログインを試さずに失敗します (要求には 401 を返します)。`PASSWORD` などの設定を直してサーバーを起動し直すか、ルーター側を直したときは `POST /api/login` でログインし直してください (TMP の経路は起動し直しだけ)。

422 の `detail` はどの項目がなぜ不正かを返し、送った値 (パスワード等) は含めません。
`/api/history` の 502 / 504 は、ルーターではなく Prometheus の失敗です (502 はエラーの応答か解釈できない応答、504 は接続できない)。`detail` には、認証情報を含みうる `PROMETHEUS_URL` を入れません。

### Wi-Fi トグル例

```bash
curl -X POST http://127.0.0.1:8000/api/wireless \
  -H 'Content-Type: application/json' \
  -d '{"band":"band5_1","network":"host","enable":false}'
```

`band` は `band2_4` / `band5_1` / `band6`、`network` は `host` / `guest` (enum で検証)。

ゲスト Wi-Fi は band ごとの設定です。`network` が `guest` のときは `band` を省略でき、guest が別扱いでない
band のゲストを 1 回の書き込みでまとめて切り替えます。対象は、Deco アプリの経路の read
(`/api/app/wireless/wlan/read`) で guest の `is_separate` が true でない band で、BE85 では 2.4 GHz と 5 GHz です。
応答の `updated` に切り替えた band が入り、対象が無ければ 404 です。

6 GHz のゲスト (`is_separate: true`) は、`enable: false` でも止めません。止めるには `band6` を指定して呼びます。
6 GHz のゲストは Deco アプリでも別に設定するもので、BE85 では未設定のまま暗号化方式が OWE (パスワードの
無い方式) になっています。`band6` を指定して有効にすると、パスワードの無いゲスト SSID が出るおそれがあります。

```bash
# ゲスト Wi-Fi をまとめて止める
curl -X POST http://127.0.0.1:8000/api/wireless \
  -H 'Content-Type: application/json' \
  -d '{"network":"guest","enable":false}'
```

Wi-Fi の書き込み (`/api/wireless`・`/api/wireless/config`) は、Deco アプリと同じ TMP の経路
(`wireless/wlan/write`、opcode `0x4008`) で行います。luci の `admin/wireless?form=wlan` の write は
guest の書き込みを HTTP 500 で落とすので、`/api/luci/wireless/wlan/write` ではなく
`/api/app/wireless/wlan/write` を使ってください。
読み取り (`GET /api/wireless`) は luci の `admin/wireless?form=wlan` の設定を返し、`ssid` / `password` は平文に戻します
(UTF-8 として読めない値は `null`)。luci が返さない次の値は TMP から読んで足すので、読み取りにも TMP の設定が要ります。

- band の host / guest の `encryption_mode` / `enable_wpa3` と、guest の `host_isolation` / `is_separate` /
  `access_duration` / `remain_time` (`access_duration` の残りの秒数) / `bandwidth_limit`: `wireless/wlan/read` から。
  `is_separate` より後の値はルーターが返したままで、数値が文字列のことがあります。
- MLO の host の `encryption_mode` / `band` (使う帯域) / `band_list` (選べる帯域の組み合わせ): `wireless/mlo_network/read` から。

書き込みには TMP の設定 (`TPLINK_EMAIL`) が要り、失敗したときの status と、書き込みの直後や
ルーターが接続を切った直後に 504 になりうることは、`/api/app/...` と同じです (後述)。

### Wi-Fi 詳細設定の変更 `/api/wireless/config`

`band` × `network` (host / guest) ごとに
`enable` / `ssid` / `password` / `enable_hide_ssid` / `channel` / `channel_width` / `mode` /
`encryption_mode` / `enable_wpa3` を指定できます (指定したフィールドのみ送信)。guest では、さらに
`host_isolation` / `access_duration` / `bandwidth_limit` (`enable` / `downstream_bandwidth` /
`upstream_bandwidth` の 3 つとも。ルーターは欠けた項目のある帯域制限を拒みます) も指定できます (host に指定すると 422)。`ssid` / `password` は**平文で渡すと内部で
base64 エンコード**します (ルーターは base64 で保持するため)。

- `channel` / `channel_width` / `mode` は band の radio の設定で、`network` によらず band 全体に効きます。
  `channel` の 0 は自動です。`GET /api/wireless` の `channel` は、自動のときも実際に使っているチャンネルを
  返すので、書いた値と一致しないことがあります。
- `access_duration` は秒で、-1 は無期限です。`bandwidth_limit` の上限は kbps で、Deco アプリは 1 Mbps を 1024 とします。

```bash
# ゲスト Wi-Fi の SSID とパスワードを変更
curl -X POST http://127.0.0.1:8000/api/wireless/config \
  -H 'Content-Type: application/json' \
  -d '{"band":"band5_1","network":"guest","settings":{"enable":true,"ssid":"My Guest","password":"secretpass"}}'
```

> Wi-Fi 設定の変更は接続中クライアントに一時的な影響があります。`settings` は未知フィールドを
> 拒否 (`extra="forbid"`) し、最低 1 項目の指定が必須です。設定値は `GET /api/wireless` の構造
> (`band.host` / `band.guest`) に対応します。

### システムログ `/api/system/log`

`admin/log_export?form=feedback_log` を `operation:build` → `operation:read` の順に呼びます
(Web UI と同じ手順。build でルーター側に level で絞ったスナップショットを作らせる)。
ルーターの状態を変えるので、GET ではなく POST で受けます。

```bash
curl -X POST http://127.0.0.1:8000/api/system/log \
  -H 'Content-Type: application/json' -d '{"level":3,"index":0,"limit":100}'
```

JSON の本文は必須で (無いと 422)、項目はすべて省略でき、省略した項目は既定値になります (`{}` で全レベルの先頭ページ)。

- `level`: `/api/system/log-types` の `value` (1 ALERT 〜 7 DEBUG、8 ALL。既定 8)。その重要度までを含む
- `index`: 0 始まりのページ番号 (既定 0)
- `limit`: 1 ページの件数 (既定 100)
- 応答: `{"totalNum": <limit での総ページ数>, "currentIndex": <index>, "logList": [{"content": "..."}]}`
- Deco は、新しい方の行が欠けたログを、成功の応答で返すことがあります。応答からは見分けられないので、あるはずの新しい行が無ければ、もう一度呼んでください (呼ぶたびにスナップショットを作り直します)。

### ファームウェア更新チェック `/api/system/firmware`

`admin/cloud?form=firmware_status` の `operation:check` で TP-Link cloud に問い合わせ、ノードごとの
`software_ver` / `new_version` / `need_to_upgrade` などを返します (数秒かかる)。更新の適用
(`operation:download` / `upgrade`) は提供しません。

### 汎用パススルー `/api/raw`

任意の Deco エンドポイントを直接叩けます。レスポンスは復号済みのエンベロープ全体
(`result` / `error_code` または `success` / `data`) をそのまま返します。ルーターが
エンベロープでエラーを返しても 200 で返し、呼んだ endpoint の HTTP エラーや不正な応答は 502 にします
(ログインや通信の失敗は「エラー」の表のとおり 401 / 504)。

```bash
curl -X POST http://127.0.0.1:8000/api/raw \
  -H 'Content-Type: application/json' \
  -d '{"path":"admin/client?form=client_list","operation":"read","params":{"device_mac":"default"}}'
```

- `path`: `admin/<module>?form=<form>` 形式の相対パス (英数字と `_`、`/`、1 つの `?form=` のみ)
- `operation`: `read` / `write` / `load` / `list` / `get` / `set` / `add` / `edit` / `remove` / `operate` / `check` / `build` (enum)
- `params`: 任意の追加パラメータ (省略可)

> `operation: write` と適切な `params` を渡すと設定を変更できる強力な口です。

### luci・Deco アプリの操作 `/api/luci/...`・`/api/app/...`

ルーターが受け付ける操作を、1 操作 1 endpoint で呼べます。一覧は FW 1.3.0 のイメージから復元したもので
([docs/protocol.md](docs/protocol.md)「ファームウェアから復元した操作の一覧」)、`/docs` に module・controller ごとの tag で並びます。

- `POST /api/luci/<module>/<form>/<operation>`: luci の Web API (`admin/<module>?form=<form>`。`locale` だけは
  `admin/` が付かない) を、その operation で呼びます。
- `POST /api/app/<controller>/<form>/<operation>`: Deco アプリと同じ経路 (TMP) で、その操作の opcode を呼びます。
  luci には無い機能 (ポートフォワード・DHCP の lease・HomeShield・QoS・Wi-Fi のスケジュール・VPN・LED 等) はこちらにあります。

本文の `params` はルーターへそのまま渡し (省略可)、成功応答の本体 (`result` / `data`) を返します。ルーターがエラーを
返したら 502 です。各 endpoint の OpenAPI には、呼ぶ form (`x-deco-luci-path`) か opcode (`x-deco-tmp-opcode`)、
operation (`x-deco-operation`)、破壊的操作か (`x-deco-destructive`)、ルーターの設定を変えず、診断・スキャン・
初期設定などの処理も始めずに値を返す操作か (`x-deco-read-only`) を載せています。`x-deco-read-only` は form と
operation の名前から判断した値で、ファームウェアの処理は確かめていません。false には、設定を変える操作と、名前から
副作用が無いと言い切れない操作の両方が含まれます。2 つが同時に true になることはなく、`confirm: true` を求めるかは
`x-deco-destructive` だけで決まります。

```bash
# DHCP の予約の一覧 (luci)
curl -X POST http://127.0.0.1:8000/api/luci/client/addr_reservation/getlist -H 'Content-Type: application/json' -d '{}'
# ポートフォワードの一覧 (Deco アプリの経路)
curl -X POST http://127.0.0.1:8000/api/app/nat/vs/getlist -H 'Content-Type: application/json' -d '{}'
```

Deco 自体やネットワーク全体に届かなくなる操作 (再起動・初期化・ファームウェアの更新・WAN の切断・LAN・WAN・mesh・
IPTV の接続設定やポートの媒体・動作モード・メインノード・mesh グループの変更) と、元に戻せない操作 (ノードや cloud の紐付けの変更・
管理アカウントや TP-Link ID の変更・ログ・履歴・レポート・メッセージの消去) は、`/api/reboot` と同じく `confirm: true` が必須です
(`false` は 400、欠落や型違いは 422)。Wi-Fi や VPN など、この API から設定し直せる個別の設定の変更は、
`/api/wireless` と同じく確認なしで実行します。

- この API は `params` を検証せずにそのまま送ります。必要な項目と制約は操作とファームウェアごとに異なり、
  ルーターが受け付けない値はルーターのエラー (502) になります。設定の write は、同じ form の read の応答が
  形の手がかりになります。
- OpenVPN のプロファイルの追加・更新 (`/api/app/vpn_client/server/insert`・`update`) は、設定ファイルが
  ルーターにアップロード済みであることを前提にします。この API はファイルを送れないので、OpenVPN は
  Deco アプリで設定してください。
- TMP の write の後、ルーターは設定を反映する間 TMP の port を閉じることがあります。
  その間の `/api/app/...` と Wi-Fi の書き込みは 504 になります。ルーターがセッションを切った直後の要求も、送った後に切断を
  知るので 504 になることがあり、その要求は再送しません (次の要求で接続し直します)。
- TMP の要求は 1 つの packet (本文は約 64 KiB まで) で送るので、それを超える `params` (Wi-Fi の書き込みでは設定) は 413 です。
- 応答はルーターが保存している値をそのまま返します。Wi-Fi・PPPoE・VPN (WireGuard の鍵を含む)・ゲストの
  ポータルなどのパスワードや鍵も含みうるので、API を公開する範囲に注意してください。
- 一覧に含めないもの: ログイン前の手順、mesh のノード間の処理、debug 用の opcode、multipart やファイルの
  送受信を前提とする form (設定のバックアップ・復元、ファームウェアの upload)、管理パスワードや cloud の
  token を返す read。

### 再起動例 (破壊的操作)

```bash
curl -X POST http://127.0.0.1:8000/api/reboot \
  -H 'Content-Type: application/json' -d '{"confirm":true}'
```

`confirm` は JSON の `true` のときだけ再起動し、`false` は 400、欠落や `"true"`・`1` などの型違いは 422 です。
`macs` で再起動するノードの MAC を指定でき、省略・`null`・空の配列なら全ノードを再起動します。

## 開発

作業は main から切ったブランチで行い、PR で merge します。commit message は [Conventional Commits](https://www.conventionalcommits.org/) で書きます。コードの構成・ツール構成・CI・依存の更新・GitHub の設定は [docs/development.md](docs/development.md) に、ルーターとの通信の仕組みは [docs/protocol.md](docs/protocol.md) にあります。

検査やテストは `mise run <task>` で実行します。タスクの一覧は末尾の「[タスク](#タスク)」にあります。

## 注意

- ローカルネットワーク内 (同一サブネット) からの利用を想定しています。
- 状態を変えるリクエストは、ブラウザが付ける `Origin` が `Host` と違うと 403 にします。これで別のサイトのページから操作されるのを防ぎます。
- `Host` が localhost・127.0.0.1・`ALLOWED_HOSTS` の名前でないリクエストは 400 にします。DNS rebinding (攻撃者のドメインをこのサーバーの IP アドレスに向け、別のサイトのページから同じ origin として読み書きする攻撃) では `Host` が攻撃者のドメインになるので、これで防ぎます。リバースプロキシを置くときは、`Host` をブラウザが送ったまま転送し (nginx なら `proxy_set_header Host $http_host;`)、その名前を `ALLOWED_HOSTS` に入れてください。
- Deco のファームウェアによってレスポンスのフィールドが異なる場合があります。
  `/docs` の生 JSON も確認してください。

## 免責 / Disclaimer

本プロジェクトは **TP-Link 非公式**であり、TP-Link 社とは一切関係ありません。
Deco の公開されていないローカル API をリバースエンジニアリングして利用しています。

- **自分が管理権限を持つ機器に対してのみ**使用してください。
- ファームウェア更新で API が予告なく変わる可能性があります。
- 本ソフトウェアは現状有姿 (AS IS) で提供され、いかなる保証もありません。
  利用によって生じた損害について作者は責任を負いません。

## 謝辞 / Acknowledgements

ログインの暗号化フロー (RSA + AES-CBC + 署名) は、以下の公開リバースエンジニアリング
成果を参考に再実装しています。

- [AlexandrErohin/TP-Link-Archer-C6U](https://github.com/AlexandrErohin/TP-Link-Archer-C6U)
  (GPL-3.0) — TP-Link / Deco の暗号化ログイン手順
- BE85 本体の Web UI (`tpEncrypt.js` 等) を解析し、`md5("admin"+password)` 署名や
  `device_mac` パラメータ等の機種固有の挙動を確認
- [mthsg/pydeco-tmp](https://github.com/mthsg/pydeco-tmp) (MIT) — TMP の SSH 認証と framing の公開解析。
  opcode の一覧は BE85 のファームウェアから復元した
- [freeKC/tapo-v4-protocol](https://github.com/freeKC/tapo-v4-protocol) (MIT) /
  [JurajNyiri/pytapo](https://github.com/JurajNyiri/pytapo) (MIT) — TP-Link の TPAP (SPAKE2+) の公開解析。
  M/N 点・transcript・鍵スケジュールを参考にし、BE85 FW 1.3.0 の `libtpap.so` と一致を確かめた。TLS + TSCP の
  framing と `<email>/<password>` の credential 形式は BE85 のファームウェアから復元した

## ライセンス / License

Copyright (C) 2026 Mizuki Sango (msageha)

[AGPL-3.0-only](LICENSE) で公開しています。配布するときは、著作権表示 (Web UI の権利の表示を含む) を残し、受け取る人にソースコードを同じライセンスで提供する必要があります。改変版をネットワーク越しに使わせるときも、使う人にソースコードを同じように提供する必要があります。

## タスク

タスクは `mise run <task>` で実行します。`mise.toml` の `[tasks]` を変更した場合は
`mise run docs` を実行し、以下の一覧を更新してください (pre-commit hook からも自動実行されます)。

<!-- dprint-ignore-start -->
<!-- mise-tasks -->
## `build-image`

- **Usage:** `build-image`

Docker イメージ deco-be85-api:latest を build する

## `build-web`

- Depends: openapi-client

- **Usage:** `build-web`

web UI をビルドし、API が /static/ で配信する api/src/api/static に置く

## `check-image`

- Depends: build-image

- **Usage:** `check-image`

Docker イメージを build し、read-only・capability なしで起動して /api/health と web UI が応答するかを確かめる (CI の image job と同じ)。Deco には接続しない

## `clean`

- **Usage:** `clean`

キャッシュと coverage の生成物を削除する

## `dev`

- **Usage:** `dev`

API の開発サーバーを http://127.0.0.1:8000 で起動する。ソースを変えると自動で再起動する。PASSWORD・TPLINK_EMAIL は fnox.toml から復号して渡す

## `dev-web`

- Depends: openapi-client

- **Usage:** `dev-web`

web UI の開発サーバーを http://127.0.0.1:4321/static/ で起動する。/api への要求は mise run dev のサーバーへ送る

## `docs`

- **Usage:** `docs`

README.md のタスク一覧を mise.toml から生成し直す

## `format`

- **Usage:** `format`

API の Python のファイルを整形し、import を並べ替える

## `format-web`

- Depends: install-web

- **Usage:** `format-web`

web UI のファイルを整形し、import と CSS のプロパティを並べ替える

## `install-web`

- **Usage:** `install-web`

web UI の依存を web/pnpm-lock.yaml どおりに入れる。web UI のタスクが先に実行する

## `lint`

- **Usage:** `lint`

API の Python の lint と整形 (ruff)、モジュール間の依存の向き (import-linter)、型 (ty) を検査する

## `lint-web`

- Depends: openapi-client

- **Usage:** `lint-web`

web UI の型 (astro check)、lint と整形 (biome) を検査する

## `openapi-client`

- Depends: install-web

- **Usage:** `openapi-client`

API の OpenAPI から、web UI が API を呼ぶ関数と型 (web/src/api/generated.ts) を orval で生成する。web UI の検査・build・開発サーバーが先に実行する

## `pre-commit`

- **Usage:** `pre-commit`

全ファイルに pre-commit の hook を実行する (CI の prek job と同じ検査)

## `run-image`

- Depends: build-image

- **Usage:** `run-image`

Docker イメージを build し、root filesystem を read-only にして capability をすべて外した状態で port 8000 で起動する。PASSWORD・TPLINK_EMAIL は fnox.toml から復号し、ほかの設定は環境変数をそのまま渡す

## `test`

- **Usage:** `test`

API のテストを並列に実行し、coverage を表示する。実機には接続しない
<!-- /mise-tasks -->
<!-- dprint-ignore-end -->
