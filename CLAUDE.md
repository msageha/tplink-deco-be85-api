# CLAUDE.md

TP-Link Deco BE85 のローカル Web API (luci) を FastAPI でラップした REST サーバーと、その操作をブラウザから行う web UI (`web/`)。
endpoint 一覧と使い方は README.md、ログインフロー・TMP・ファームウェアから復元した操作の一覧と実機で確認した挙動は docs/protocol.md、コードの構成・ツール・CI・依存の更新・リポジトリ設定は docs/development.md にある。

## セットアップと検証

- `mise install`: ツールのインストール、`uv sync --locked --project api` (`api/.venv` の作成)、`pnpm --dir web install --frozen-lockfile` (`web/node_modules`)、git hooks (pre-commit / commit-msg / pre-push) のセットアップ (CI では git hooks を入れない)。旧 pre-commit (`uv run pre-commit install`) の hook が残る clone では `mise exec -- prek install --force` で置き換える。
- `mise run test`: coverage 付き pytest (xdist で並列)。オフラインで完結し、実機には触れない。
- `mise run format`: `api/` 全体の import の並べ替えと ruff format。commit 時の `ruff-isort` / `ruff-format` hook は commit するファイルだけを整形する。
- `mise run lint`: ruff check / ruff format --check / lint-imports / ty check。pre-commit の `lint` hook も同じ task を呼ぶ。
- `mise run format-web` / `mise run lint-web`: `web/` の biome の整形と、astro check / biome check。`lint-web` (と `build-web`・`dev-web`) は先に `mise run openapi-client` で API の OpenAPI から API を呼ぶ関数と型 (`web/src/api/generated.ts`。追跡しない) を orval で生成する。pre-commit の `lint-web` hook は同じ task を呼び、`format-web` hook は commit するファイルだけを biome で整形する。
- `mise run build-web`: `web/` をビルドして `api/src/api/static/` (追跡しない) に置く。API が `/static/` で配信し、`GET /` はそこへ redirect する。`/docs` の Swagger UI も、CDN からではなく、web の build が `static/swagger-ui/` に置く `swagger-ui-dist` のファイルを読む。`mise run dev-web` は astro dev で、`/api` を `mise run dev` の API へ proxy する。
- `mise run pre-commit`: pre-commit stage の hook (dprint、jactionlint、zizmor、hadolint、typos、ruff の整形 / lint、gitleaks 等) を全追跡ファイルに実行する。CI の `prek` job と同じ検証 (commit-msg stage の commitlint と、zizmor・jactionlint の online の検査は含まない)。`test` hook は pre-push で `mise run test` を実行するが、push 前に自分でも `mise run test` を流す。
- commit 時の hook (dprint・ruff の整形・README のタスク一覧の同期) がファイルを書き換えると、その commit は失敗する。書き換えた差分を見直し、stage し直してから commit し直す。`.pre-commit-config.yaml` を変えたら `mise exec -- prek install` で hook を登録し直す。
- zizmor・jactionlint の online の検査 (impostor-commit 等) は CI の `prek` job が token 付きで行い、hook は offline の検査だけを行う。`.github/` を変えたら、`ZIZMOR_GITHUB_TOKEN=$(gh auth token) mise exec zizmor -- zizmor --persona auditor --strict-collection .` で CI と同じ範囲を確かめる。
- `mise run dev`: 開発サーバー (http://127.0.0.1:8000)。`PASSWORD`・`TPLINK_EMAIL` は `fnox.toml` (age で暗号化) を `fnox exec` が復号して渡し、`DECO_HOST` は `mise.toml` の `[env]` が渡す。`fnox.toml` の鍵で復号する環境では 1Password CLI (`op`) で age の秘密鍵を読むので、1Password の承認 (Touch ID 等) を待って止まることがある。
- `mise run check-image`: Docker イメージを `deco-be85-api:latest` として build し、ダミーの設定・read-only・capability なしで起動して `/api/health` と Web UI (HTML と、それが読む JS・CSS と、JS が `"./<name>.js"` で import するファイル) の応答と、HTML が別のサイトのページへの埋め込みを禁じるヘッダ (`frame-ancestors 'none'`) と毎回の検証を求めるヘッダ (`no-cache`)、`_astro/` のファイルが検証なしのキャッシュを許すヘッダ (`immutable`) を返すことを確かめる (CI の `image` job が amd64 / arm64 で同じ task を実行する)。image の build の入力 (`Dockerfile`・`.dockerignore`・`mise.toml`・`mise.lock`・`api/.python-version`・`api/pyproject.toml` の依存・`api/uv.lock`・`api/src/`・`web/`) か、この task を変えたら実行する。Docker を使えない環境では、その変更を含む commit で走った PR の `image` job の結果で確かめ、無ければ未検証と報告する。ランナーは distroless で shell が無いので、中は `docker run --rm --entrypoint python deco-be85-api:latest -c '<code>'` で調べる。
- `mise run docs`: `mise.toml` の tasks を変更したあと README のタスク一覧を同期する。

## 構成

Python のプロジェクト (`pyproject.toml`・`uv.lock`・`src/`・`tests/`) は `api/` の下にあり、Python の mise task はそこで実行する。以下のパスは、`web/` を除いて `api/` からの相対パス。

- `src/deco/`: Deco ローカル API クライアント (FastAPI 非依存)。`crypto.py` (luci の AES / RSA 暗号化と署名、TMP の AES-128-CCM の `TmpSessionCipher`)、`spake2p.py` (TMP (TPAP) の SPAKE2+ 認証)、`client.py` (luci のログイン・再ログイン・endpoint 呼び出し)、`tmp.py` (Deco アプリの経路: TLS + TPAP + TMP の opcode 呼び出し)、`catalog.py` (FW 1.3.0 から復元した luci form と TMP opcode の一覧。復元の方法は docs/protocol.md の「ファームウェアから復元した操作の一覧」)、`exceptions.py`。
- `src/api/`: FastAPI 層 (`routes.py` / `models.py` / `service.py`)。`service.py` が `DecoClient`・`TmpClient` をそれぞれの lock + worker thread で直列実行する。`routes.py` は `catalog.py` の操作ごとに `/api/luci/...`・`/api/app/...` を登録する。`src/main.py` が例外 → HTTP status の対応を持つ。
- `src/api/web.py`: web UI の静的ファイル (`src/api/static/`) の配信。hash 付きのファイル (`_astro/`) は immutable、ほかは毎回検証させるキャッシュのヘッダを付ける。CSP は Astro がビルド時に各ページの `<meta>` に出し、`<meta>` で指定できない埋め込みの禁止 (`frame-ancestors`) と `X-Content-Type-Options: nosniff` は `src/main.py` の middleware が付ける。
- `web/`: Astro (static build, `base: "/static"`) + React + Tailwind CSS。`src/pages/` の各ページが `src/components/` の React コンポーネントを `client:load` で載せ、データはブラウザから API を呼んで取る。API は orval が生成した `src/api/generated.ts` の関数で呼び、失敗の応答は生成した関数が使う `src/api/client.ts` の `fetcher` が `ApiError` にする。「上級者向け」のページは実行時に `/openapi.json` を読み、全 endpoint を機能 (luci の form・TMP の controller と form、ほかは path) ごとにまとめて出す (endpoint の一覧を web 側に重ねて持たない)。機能を開くと入力の要らない読み取りの操作で今の値を読み、対になる write / set があれば、値を編集して変えた項目だけを `params` で送り、読み直した値と照らし合わせる (`lib/values.ts`)。専用の画面がある機能 (`lib/dedicatedPages.ts`) は、ルーターが求める項目のまとまりと型を専用の画面が整えて送るので、ここでは表示だけにしてその画面へ案内する。ほかの操作の入力欄は OpenAPI の schema から作る (`lib/fields.ts`)。データの読み込みは `useLoad` が持ち、自動更新 (`AUTO_REFRESH_INTERVAL_MS`) と書き込み後の読み直しは前の表示を残したまま行う (編集中のフォームを作り直さない)。実機の設定を変える操作は `useConfirmedWrite` の確認のダイアログを通して送る。画面の言葉は詳しくない人に向けて書き、失敗は `lib/errors.ts` の `describeProblem` で人に向けた文と技術的な内容に分ける (上級者向けのページだけは技術的な内容をそのまま出す)。
- `src/settings.py`: 環境変数 (pydantic-settings)。`PASSWORD` / `TPLINK_EMAIL` / `DECO_HOST` / `ACCOUNT` / `VERIFY_SSL` / `TIMEOUT` / `TMP_PORT` の名前は Home Assistant 側の compose が依存しているので変えない。
- `tests/`: 機能ごとの e2e テスト。xdist の worker ごとに `uvicorn main:app` を subprocess で起動し、luci のログインフローと暗号化を実装した fake の Deco (`tests/harness.py`) と、TLS + TPAP + TMP を実装した fake (`tests/fake_tmp.py`。SPAKE2+ verifier は `tests/spake2p_verifier.py`) につなぐ。テストは catalog の中身を OpenAPI の `x-deco-*` から読む。入力の全域で成り立つ契約は Hypothesis の property で書く。src の内部を直接 import・patch しない (プロトコルの暗号は fake 側で別に実装する)。
- 層の依存は `pyproject.toml` の `[tool.importlinter]` が検査する。`deco` は `api`・`main`・`settings` に、`api` は `main` に依存しない。`api` は `routes` / `web` → `models` / `service`、`deco` は `client` / `tmp` → `crypto` / `exceptions` / `catalog` / `spake2p` の向きにだけ依存する。fastapi・starlette は `api` (と検査の外の `main`)、Crypto は `deco.crypto`・`deco.spake2p`、requests は `deco.client` だけが直接 import でき (TMP の TLS は stdlib の ssl)、`api`・`deco` は pydantic_settings を import しない。`api`・`deco` の直下にモジュールを足したら、`exhaustive = true` の契約の `layers` にも足す。

## 規約

- commit message は Conventional Commits (`type(scope): subject`)。commit-msg hook の commitlint (prek が `language: node` の隔離環境に入れ、規則は `.config/commitlint.config.mjs`) が検査し、CI の `pr-title / pr-title` が PR タイトルを同じ規則で検査する。
- json / yaml / markdown / toml / Dockerfile は dprint、python は ruff、`web/` の ts / tsx / astro / css は biome で整形する。手で整えず、`mise run format` (python)・`mise run format-web` (web) と `mise run pre-commit` (全種類) に任せる。
- ruff / ty / import-linter は `uv run --locked` で `api/uv.lock` のバージョンを使う。pre-commit 側にバージョンを持たず、hook は mise の task か `mise exec uv -- uv run --locked --project api` を呼ぶ。
- `.gitignore` はホワイトリスト方式。新しいファイルを追跡するときは対応する `!` の行を追記する。
- `web/` の依存は pnpm で入れ、`web/pnpm-workspace.yaml` が公開から 7 日未満の版を拒む。`Dockerfile` は node・pnpm・uv を `mise.lock` から入れるので、版は `mise.toml` だけで決まる。
- ツールは `mise.toml` に exact version で pin し、変更したら `mise lock` で `mise.lock` を追従させる。Python 本体は uv が管理する。
- Python は 3.14 以上で、minor は `api/.python-version` で固定する (uv が手元・CI・Docker の build で読む)。ruff・ty は strict に設定している (例: 2 引数目以降は keyword-only、相対 import 禁止、ty は全規則を error)。
- lint の指摘は原因を直し、設定 (ruff・ty の規則、`.hadolint.yaml` の severity・`trustedRegistries`・`label-schema`、hook の option) を緩めて通さない。原因を直せない誤検知だけを除外し、理由を添える: python は規則名付きの `# noqa: <code>`・`# ty: ignore[<rule>]` (`# type: ignore` は無効)、hadolint は `.hadolint.yaml` の `ignored` (Dockerfile 内の `# hadolint ignore=` は効かない)、typos は `typos.toml` の `[default.extend-words]` (綴りを変えられない識別子は `[default.extend-identifiers]` で識別子ごと)。jactionlint と zizmor の指摘は workflow を直して解消し、直せない誤検知だけを理由を添えた ignore コメントか `.github/jactionlint.yaml` で除外する。
- workflow の `uses:` は commit SHA で固定し、バージョンをコメントで併記する。
- コメント・ドキュメントは日本語で書き、技術用語・識別子は原語のまま使う。
- 実機への write 系 (`POST /api/wireless*` / `/api/reboot` / `/api/raw` の `read`・`load`・`list`・`get` 以外の `operation` (`write`・`set`・`add`・`edit`・`remove`・`operate`・`build` 等)、`/api/luci/...`・`/api/app/...` のうち OpenAPI の `x-deco-read-only` が false の operation) は指示があるときだけ叩く。TMP (TPAP) の SPAKE2+ 認証の失敗も実機が回数制限するので、誤った email・パスワードでの接続を繰り返さない。read 系と `POST /api/system/log` (ログのスナップショットを作るだけで設定は変えない) は自由に叩いてよい。誤パスワードでのログイン失敗は実機側で回数制限される (`attemptsAllowed: 8`) ので、故意の失敗は繰り返さない。
