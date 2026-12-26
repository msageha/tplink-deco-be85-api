# 仕組み

Deco の管理画面と同じログインフローを再現しています。

1. `POST /cgi-bin/luci/;stok=/login?form=keys` … パスワード暗号化用 RSA 公開鍵を取得
2. `POST /cgi-bin/luci/;stok=/login?form=auth` … 署名用 RSA 公開鍵 (512 bit) + `seq` を取得
3. セッションごとにランダムな AES-128-CBC 鍵 / IV を生成
4. リクエスト本文を AES 暗号化し、署名を RSA 暗号化 (53 byte チャンク)
   - ログイン時の署名: `k=<key>&i=<iv>&h=<hash>&s=<seq+len>` (AES 鍵 / IV を同梱)
   - ログイン後の署名: `h=<hash>&s=<seq+len>`
   - `hash = md5("admin" + password)` … 認証後エンドポイントはこの hash を検証する
5. `form=login` で `stok` と `sysauth` Cookie を取得し、以降のリクエストで利用

> 実機 (BE85 / FW 1.2.2) の Web UI を解析して確認した挙動です。署名 hash には
> ローカル管理アカウント名 `admin` を使い、TP-Link ID (メール) は luci の Web API では使いません (TMP では使います)。

この手順は、`keys` で受け取った公開鍵が本物の Deco のものかを確かめません。Deco は同じ luci を HTTPS (443) でも
提供しますが、証明書は自己署名 (`CN=tplinkdeco.net`) で CA では確かめられません。そこで `DecoClient` は、証明書の SHA-256 fingerprint
(`DECO_CERT_SHA256`) を渡されると、一致しない証明書の相手には要求を送りません。Deco は uhttpd の HTTPS を有効にするたびに
証明書と鍵を作り直すので、固定した fingerprint は、再起動や LAN の IP アドレスの変更のたびに合わなくなります。
鍵も変わるので、証明書の代わりに証明書の公開鍵を固定しても同じです (BE85 / FW 1.3.0 のファームウェアで確認)。

```mermaid
sequenceDiagram
    participant C as DecoClient
    participant R as Deco (luci)
    C->>R: POST login?form=keys
    R-->>C: パスワード暗号化用 RSA 公開鍵
    C->>R: POST login?form=auth
    R-->>C: 署名用 RSA 公開鍵 + seq
    Note over C: AES 鍵 / IV を生成 (SessionCipher)
    C->>R: POST login?form=login<br/>data = AES(RSA(password)), sign = RSA(k, i, h, s)
    R-->>C: AES(stok) + Set-Cookie: sysauth
    C->>R: POST ;stok=…/admin/…?form=… (Cookie: sysauth)<br/>data = AES(body), sign = RSA(h, s)
    R-->>C: {"data": AES(envelope)}
```

暗号化は `api/src/deco/crypto.py` (`SessionCipher`)、ログイン / 通信は
`api/src/deco/client.py` (`DecoClient`) にあります。

## Deco アプリの経路 (TMP)

Deco アプリは luci の Web API ではなく、TMP (Tether Management Protocol) でルーターを操作します。FW 1.3.0 で
SSH (dropbear, port 20001) は閉じ、Deco アプリは TPAP (tpapsvr, port 30001) の TLS で認証するようになりました。
この API もその経路を使います。3 つの層からなります。

1. **TLS + SPAKE2+ (TPAP)**: Deco の 30001 に TLS で接続し、SPAKE2+ (P-256, RFC 9383) で認証する。pake_register の
   username は TP-Link ID の email の SHA-256 (hex) で、ルーターはこれでオーナーのアカウントを引く。SPAKE2+ の
   credential は `<email>/<password>` の文字列で、ルーターは登録時にこの文字列から verifier を作って保存する
   (BE85 FW 1.3.0 の `accountmgnt.lua` を復元して確認)。PAKE なので、正しい credential の verifier を持たない接続先は
   応答の `dev_confirm` を作れず、credential は渡らない。認証後、同じ TLS 接続上の "TMP" チャネルにセッション鍵
   (AES-128-CCM) で暗号化した packet を載せる。tpapsvr がそれを復号してルーター内の TMP のデーモン
   (`127.0.0.1:20002`) へ中継する。
2. **TMP packet**: 16 byte の header (CRC32)。暗号化した本文の中身がこの packet で、最初に opcode `0x0001` で
   セッションを割り当てる。途中に届く keep-alive には応答する。
3. **business packet**: TMP packet の payload。20 byte の header (opcode・txid・本文全体の CRC32・全体長・offset) と
   JSON の本文 (`{"config_version": <ミリ秒>, "params": {...}}`)。応答は要求と同じ opcode・txid で返り、長い応答は
   分割され (実機では 8 KiB 程度ずつ)、offset を付けた PULL で続きを取る。分割された断片も、business の CRC32 には
   本文全体のものが入る。opcode か txid が違う packet (クライアントの接続イベントの通知等。通知の txid はルーター側の
   番号で、要求と重なりうる) は読み捨てる。ルーター側では `tmpsvr` が opcode を
   `luci.controller.admin.mobile_app.<controller>` の form・operation に変換して呼び、応答は luci と同じ
   `{"error_code": 0, "result": ...}`。

```mermaid
sequenceDiagram
    participant C as TmpClient
    participant P as Deco (tpapsvr :30001, TLS)
    participant T as tmpsvr (127.0.0.1:20002)
    C->>P: TLS handshake
    C->>P: pake_register (user = SHA-256(email))
    P-->>C: dev_salt・dev_random・dev_share
    C->>P: pake_share (user_share・user_confirm)
    P-->>C: dev_confirm・stok (セッション鍵を確立)
    C->>P: opcode 0x0001 (AES-128-CCM で暗号化)
    P->>T: 復号して中継
    T-->>C: token
    C->>P: opcode + JSON (txid n)
    P-->>C: keep-alive・通知 (opcode か txid が違う)
    P-->>C: 応答の先頭 (txid n, total, offset 0)
    C->>P: PULL (txid n, offset)
    P-->>C: 応答の続き
```

TMP の通信は `api/src/deco/tmp.py` (`TmpClient`)、SPAKE2+ は `api/src/deco/spake2p.py`、セッションの AES-128-CCM は
`api/src/deco/crypto.py` (`TmpSessionCipher`) にあります。

## ファームウェアから復元した操作の一覧 (BE85 V2 / FW 1.3.0)

`api/src/deco/catalog.py` の一覧は、TP-Link 配布の FW 1.3.0 のイメージ (UBI の中の squashfs) を展開して
作りました。

- **luci**: `/usr/lib/lua/luci/controller/` の controller (Lua 5.1 bytecode。整数定数に型 9 を使う LNUM の
  拡張つき) から、`form → operation → cb` の dispatch table を復元した。HTTP の dispatcher は controller を
  深さ 2 (`*.lua` と `admin/*.lua`) までしか登録しないので、`admin/mobile_app/*.lua` は HTTP からは 404 になる。
  存在しない form・operation は HTTP 200 の `{"error_code": 1, "msg": "no such callback"}` を返す。
- **TMP**: `/usr/bin/tmpsvr` の opcode の表 (opcode と URI・form・operation の構造体の配列。文字列は
  `R_AARCH64_RELATIVE` の relocation から解決する) を復元した。`0x4000-` がアプリ向け、`0x8000-` が
  初期設定と工場試験、`0xC000-` が mesh のノード間の同期で、一覧には `0x4000-0x7FFF` のうち controller の
  dispatch table に実在する操作だけを入れた。同じ組に複数の opcode があるときは最小の番号を使う。
- FW 1.2.4 との差: luci には `admin/firmware` (設定のバックアップ・復元)・`admin/wifidog` (ゲストの
  キャプティブポータル)・`network?form=flow_control` などが増え、`cloud_account?form=tmp_cmd` などが消えた。
  TMP には Wi-Fi のスケジュール・OFDMA・DoH / DoT・internet backup・アクセス制御などの opcode が増えた。
  1.2.4 の実機では、1.3.0 で増えた操作は 404 か `no such callback` になる。

FW 1.2.4 の実機で、luci の read (`client?form=traffic_stat`・`addr_reservation` の `getlist`・
`administration?form=mode` など) と、TMP の read (クライアントの一覧・ポートフォワード・DHCP の予約と lease・
LED・`upnp`・QoS・HomeShield・Wi-Fi など。分割された応答を含む) が値を返すことを確かめています。
luci の `log_export?form=feedback_log` は、`build` の時点のログを古い行から順のページで返し (`index` 0 が最も古い)、
`totalNum` はそのときの `limit` でのページ数です。各行は `Wed Dec 23 00:59:09 2026 daemon.err nrd[2958]: <本文>` の形で、
時刻は秒単位・タイムゾーン無しの Deco のローカル時刻 (`device?form=timesetting` の `timezone` は UTC からの分の文字列。例: `"540"`)
です。Deco は直近のログだけを持ち、全重要度で 1 分に数百行が出る状態では 1 時間分ほどでした。
`build` は、`error_code` 0 を返しながら、古い方の一部の行だけで切れたスナップショットを作ることがあります。
応答からは区別できず、`read` し直しても行は増えません。`build` し直すとたいてい全部の行が返りますが、続けて切れることもあります。
`device?form=speedtest` の read は、測っていない値 (`ping_time`・`ping_jitter` など) を `-1` で返します。

実機の write では、次を確かめています。

- TMP の `wireless/wlan/write` で guest の `enable` を切り替えると反映される (band ごと・複数 band の同時)。
- 同じ opcode で次の項目を今の値のまま書くと、受け付けられて値が保たれる: host の `enable`・`enable_hide_ssid`、
  guest の `ssid`・`encryption_mode`・`enable_wpa3`、radio の `channel`・`htmode`・`hwmode`。
- 同じ opcode で guest の `access_duration` (秒。-1 は無期限)・`host_isolation`・`bandwidth_limit` を変えると反映される。
  `access_duration` は文字列で送っても受け付ける。`bandwidth_limit` の上限は read では文字列で返るが、
  文字列で送ると `attempt to compare string with number` の Lua 例外で拒まれ、数値なら受け付けられる。
  `bandwidth_limit` は `enable`・`downstream_bandwidth`・`upstream_bandwidth` の 3 つがそろっていないと
  `attempt to compare nil with number` で拒まれる。拒まれた write は、同じ要求のほかの項目も反映しない。
- luci の `wireless?form=beamforming`・`ieee80211r` の write は、今の値のまま書くと受け付けられる。
- luci の `device?form=speedtest` の write は `{"type": "single", "is_auto": true}` でスピードテストを始める。read の
  `status` は測定中に `down_test`・`up_test` になり、終わると `idle` に戻って `last_speed_test_time` が変わる。
  params を付けないと、`error_code` 0 を返しながら測定を始めない (ファームウェアの `speed_test.lua` は、`type` と
  `is_auto` のどちらかが無ければ始めず、その失敗を応答に出さない)。
- luci の `wireless?form=wlan` の write は、guest の書き込みを HTTP 500 で落とす。
- TMP の `wireless/mlo_network/write` は `mlo` の全項目 (read の `band_list` を除く) を送ると反映される。
  `{"mlo": {"band": [...]}}` のように一部だけを送ると受け付けるが、MLO が無効になり `band` が空になる。
- TMP の `wireless/wifi_schedule/write` は、どの params (止める指定を含む) でも `finalize` の error で拒まれる。
- TMP の `wps/state/set` は `{"wps_list": [{"device_id": <wps/status/get の device_id>, "wps_state": "scanning"}]}`
  で WPS の受付を始め、`wps/status/get` の `wps_state` が `scanning` になり、`remaing_time` が 120 秒から減る。
  `wps_state` を `active` にしても受付は始まらず、luci 形の `{"dev", "state": "pbc"}` は `invalid args` で拒まれる。
- TMP の `nat/vs/add` は `protocol`・`service_type` を小文字 (`tcp`・`custom`) で受け付け、追加した `port_forwarding_id`
  を返す。`nat/vs/remove` は `{"port_forwarding_id"}` で消える。
- TMP の `device/led/write` は `{"enable": false}` だけでは夜間の設定 (`enable_night_mode`) が残るので、
  消すときは `enable_night_mode: false` も送る。`time_begin`・`time_end` は 0 時からの分の数値。
- TMP の `cloud/auto_upgrade/write` は、read が文字列で返す `time_begin`・`time_end` を数値で送らないと
  `attempt to compare number with string` の Lua 例外で拒む。
- Deco アプリの QoS は `smart_network/app_qos` の設定で、`tm_qos` はアプリの操作で変わらない。
  TMP の `tm_qos/write` は、どの文字列の `qos_mode` も受け付けて read でそのまま返す。
- TMP の `smart_network/app_qos/set` は、`{"dpi_qos_mode_info": [...]}` で優先するモードを変える (各モードは
  read の項目のまま、`selected` と `priority` だけを変えて送る)。`{"enable": false}` で QoS を止め、
  `smart_network/bandwidth` の `enable` も一緒に `false` になる (Deco アプリで QoS を止めたときと同じ)。
- `client/traffic_stat` の `list` と `GET /api/clients` の `up_speed`・`down_speed` は同じ値で、単位は kbps。

ほかの write は実機で確かめていません。
