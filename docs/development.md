# 開発環境と運用

README の補足として、コードの構成・ツール・依存の更新・CI・GitHub の設定をまとめます。

## コードの構成

Python のプロジェクトは `api/` の下に、web UI は `web/` の下にあります。`api/src/` 直下をトップレベルパッケージとして解決する
virtual プロジェクト (ビルドなし) で、Python の mise task は `api/` で実行し、`--app-dir src` / `pythonpath = ["src"]` /
`PYTHONPATH=src` で解決します。

```
api/
  pyproject.toml     依存とツール (ruff・ty・import-linter・pytest・coverage) の設定
  uv.lock
  src/
    deco/            Deco ローカル API クライアント (FastAPI 非依存・単体利用可)
      crypto.py        luci の AES / RSA 暗号化と署名 (SessionCipher)、TMP の AES-128-CCM (TmpSessionCipher)
      spake2p.py       TMP (TPAP) の SPAKE2+ 認証 (Spake2pProver)
      client.py        ログイン・再ログイン・エンドポイント呼び出し (DecoClient)
      tmp.py           Deco アプリの経路 (TLS + TPAP + TMP) の接続と opcode の呼び出し (TmpClient)
      catalog.py       ファームウェアから復元した luci form と TMP opcode の一覧
      exceptions.py    DecoError と、その派生 (ログイン・接続・再ログイン後の拒否・要求の大きさの失敗)
    monitoring/      Prometheus のメトリクス・推移と、ログの Loki への送信 (FastAPI 非依存)
      exposition.py    メトリクスの名前と意味、NetworkStatus から text format への変換 (/api/metrics)
      models.py        推移の応答モデル (History) と、Prometheus・Loki の要求・応答の形
      prometheus.py    PrometheusClient (query_range で推移を読む。/api/history)
      logs.py          Deco のシステムログのうち、まだ送っていない行を読む (時刻と重要度の解釈)
      loki.py          LokiClient (push API へ送る)
      exceptions.py
    api/             FastAPI 層
      routes.py        エンドポイント定義 (一覧の操作ごとの endpoint を含む)
      models.py        request / response モデル
      service.py       クライアントを lock + worker thread で直列実行する ClientService
      background.py    要求とは別に繰り返す処理 (ログの Loki への送信・スピードテストの定期実行)
      web.py           web UI の静的ファイルの配信 (キャッシュのヘッダ)
      static/          web UI のビルド結果 (mise run build-web が置く。追跡しない)
    settings.py      環境変数 (pydantic-settings)
    main.py          FastAPI アプリ、セキュリティヘッダ・API の応答の no-store・知らない Host の要求の拒否・別の origin からの書き込みの拒否の middleware、例外 → HTTP status の対応
  tests/             e2e テスト (起動した API に、luci と TMP を模した fake の Deco と、fake の Prometheus・Loki をつないで HTTP で叩く)
web/
  astro.config.mjs   base (/static)・CSP・dev server の proxy
  src/
    pages/           ページ (1 ページ 1 ファイル。中身は components/ の React コンポーネント)と、API の /docs (Swagger UI) が読む swagger-ui-dist の配布物 (swagger-ui/[file].ts)
    components/      画面と共通の部品 (読み込みの状態の表示・確認のダイアログ)
    api/client.ts    API の呼び出しの失敗の扱いと、型の無い呼び出し。呼ぶ関数と型は API の OpenAPI から生成する (src/api/generated.ts)
    lib/             OpenAPI からの操作の一覧・表示の整形・推移のグラフの座標と目盛りの計算 (chart.ts)
```

`deco/` はプロトコル層 (暗号化・ログイン・通信・base64 名の復号)、`monitoring/` は記録先 (Prometheus・Loki) とのやり取り、`api/` は Web 層という
責務分離で、`api` → `monitoring` → `deco` の向きにだけ依存します。このうち、層の向き、`monitoring/`・`deco/` から `main.py`・`settings.py` への依存の禁止、各パッケージの中の層の向き、
外部ライブラリ (fastapi・Crypto・requests) を直接 import できるモジュールは、import-linter が `mise run lint` で検査します。

```mermaid
flowchart LR
    main[main.py] --> settings[settings.py]
    main --> routes[api/routes.py]
    routes --> models[api/models.py]
    routes --> service[api/service.py]
    service --> client[deco/client.py]
    service --> tmp[deco/tmp.py]
    routes --> catalog[deco/catalog.py]
    routes --> mexposition[monitoring/exposition.py]
    routes --> prometheus[monitoring/prometheus.py]
    main --> background[api/background.py]
    background --> service
    background --> logs[monitoring/logs.py]
    background --> loki[monitoring/loki.py]
    logs --> client
    client --> crypto[deco/crypto.py]
    client --> exceptions[deco/exceptions.py]
    tmp --> crypto
    tmp --> spake2p[deco/spake2p.py]
    tmp --> exceptions
    main --> exceptions
```

## ツール

Python は 3.14 以上で、使う minor version は `api/.python-version` で固定しています。uv は手元・CI・Docker イメージの build の
どれでもこのファイルから Python を選びます。Python のツールチェーンは uv (依存関係と Python 本体)、ruff (lint + formatter)、
ty (型チェック)、import-linter (層の依存の検査)、pytest で、ruff・ty は strict に設定しています (ty は全規則を error)。
Python の依存は、`api/pyproject.toml` の `[[tool.uv.index]]` で宣言した `https://pypi.flatt.tech/simple/` から取得します。
この宣言は `UV_INDEX_URL` やユーザー設定の index より優先されるので、`uv.lock` の取得元は環境によらず同じになります。
ただし `UV_DEFAULT_INDEX` はこの宣言より優先されるので、設定すると `uv.lock` と食い違います。
それ以外のツールは `mise.toml` の `[tools]` で exact version に pin し、`mise.lock` でプラットフォームごとの
URL / checksum を固定しています。CI (`ci.yaml`) もローカルも同じ `mise.lock` からツールを解決するため、
同じ検証をローカルで再現できます。タスクの一覧は README の「[タスク](../README.md#タスク)」を参照してください。

web UI (`web/`) は Astro・React・Tailwind CSS で書き、依存は pnpm (`web/pnpm-lock.yaml`) で入れます。lint と整形は biome、
型検査は `astro check` です。web が API を呼ぶ関数と型 (`web/src/api/generated.ts`) は、API の OpenAPI から
`mise run openapi-client` が [orval](https://orval.dev/) で生成します (追跡しない。`lint-web`・`build-web`・`dev-web` が先に実行し、
Docker の build も `builder` stage が出した OpenAPI から同じ設定 (`web/orval.config.ts`) で生成する)。
`web/pnpm-workspace.yaml` で、公開から 7 日未満の版を入れず (`minimumReleaseAge`)、公開元の証明が前の版より弱い版も入れません。

```bash
mise run format                          # import の並べ替え + ruff format
mise run lint                            # ruff check + ruff format --check + lint-imports + ty check
mise run format-web                      # web/ の biome による整形
mise run lint-web                        # web/ の astro check + biome check
mise run test                            # coverage run -m pytest (並列) + report (オフライン。実機には触れません)
mise run pre-commit                      # pre-commit stage の hook を全追跡ファイルに対して実行する (CI の prek job と同じ検査)
mise exec -- gitleaks git --redact -v .  # コミット履歴全体のシークレットスキャン (CI の gitleaks / gitleaks job と同じ)
```

- [prek](https://github.com/j178/prek): pre-commit hook の実行基盤。hooks は `.pre-commit-config.yaml` で定義します。
  Python のファイルや設定が変わったとき、commit 時に `ruff-isort` / `ruff-format` hook が commit するファイルの
  import を並べ替えて整形し (未追跡のファイルは書き換えません)、`lint` hook が `mise run lint` を実行します。push 時には `test` hook が
  `mise run test` を実行します。hook は push する commit ではなく作業ツリーを検査する手元の事前検査で、push した変更の
  最終的な判定は PR の CI が行います。
  `web/` の変更では、commit 時に `format-web` hook が commit するファイルを biome で整形し、`lint-web` hook が `mise run lint-web` を実行します
  (web の型は API の OpenAPI から作るので、`api/src/` の変更でも `lint-web` を実行します)。
  ruff / ty / import-linter は `uv run --locked` で動かし、バージョンは `api/uv.lock` に一元化しています。
  main への commit は `no-commit-to-branch` hook が止めます (main は PR 必須)。この hook は実際の commit 時だけに効かせ、
  検証用の `mise run pre-commit` では実行しません (main を checkout したままでも検証できるようにするため)。
- [import-linter](https://import-linter.readthedocs.io/): `api/pyproject.toml` の `[tool.importlinter]` の契約で、
  `api` → `monitoring` → `deco` の向き、`monitoring`・`deco` が `main`・`settings` に、`api` が `main` に依存しないこと、各パッケージ内の層の向き、外部ライブラリ
  (fastapi・Crypto・requests) を直接 import できるモジュールと、`api`・`monitoring`・`deco` が pydantic_settings を import しないことを検査します (`mise run lint` の中で実行)。
  `api/src` 直下の `main.py` と `settings.py` は package ではないので、自身の import は検査の対象外です。
- [dprint](https://dprint.dev/): json / markdown / toml / yaml / Dockerfile のフォーマッタ (`dprint-fmt` hook)。
  plugin の WASM URL は `.config/dprint.json` に `url@sha256` の checksum 付きで pin します。`uv.lock` / `mise.lock` / `pnpm-lock.yaml` は対象外。
- [arbitre](https://github.com/jdx/arbitre): workflow の静的検査 (`arbitre` hook)。設定は `.github/arbitre.yaml` で、全規則を有効にする
  `pedantic` profile で warn・info の所見も失敗にし、使える action と required checks の job 名も検査します。
  `run:` スクリプトの検査に [shellcheck](https://github.com/koalaman/shellcheck) を使い、ローカルと CI で結果が変わらないように mise で pin しています。
- [hadolint](https://github.com/hadolint/hadolint): `Dockerfile` の静的検査 (`hadolint` hook)。`.hadolint.yaml` で
  style を含む全 severity を失敗にし、ベースイメージの registry を docker.io / gcr.io に限り、
  OCI label (`org.opencontainers.image.source` / `licenses`) を必須にしています。Dockerfile 内の
  `# hadolint ignore=` は無効にしているので、除外が要るときは `.hadolint.yaml` の `ignored` に書きます。
- [typos](https://github.com/crate-ci/typos): 英単語の typo 検査 (`typos` hook)。`typos.toml` で綴りを米国英語に
  統一し、生成物の `uv.lock` / `mise.lock` / `pnpm-lock.yaml` を対象外にしています。誤検知は `typos.toml` の `[default.extend-words]`
  で単語ごとに、外部ツールの option 名のように綴りを変えられない識別子は `[default.extend-identifiers]` で識別子ごとに除外します。`[files] extend-exclude` でファイルごと外すのは、生成物のように中身を直せないファイルだけです。
- [zizmor](https://docs.zizmor.sh/): workflow と `.pre-commit-config.yaml` のセキュリティ監査 (`zizmor` hook)。false positive になりうるものを含む全 finding と、
  解析できない入力を失敗にします。hook は offline の audit だけを行い、GitHub API を使う online audit (impostor-commit 等) は CI の `actions-lint` job が
  token を渡して実行します。手元で CI と同じ範囲を監査するには `ZIZMOR_GITHUB_TOKEN=$(gh auth token) mise exec zizmor -- zizmor --persona auditor --strict-collection .` を実行します。
- [gitleaks](https://github.com/gitleaks/gitleaks): シークレットスキャン。pre-commit hook (`gitleaks` hook) が
  staged 差分を、CI の `gitleaks / gitleaks` job がコミット履歴全体を対象にします。
- [commitlint](https://commitlint.js.org/): commit message を
  [Conventional Commits](https://www.conventionalcommits.org/) で検査する commit-msg hook (`commitlint` hook)。
  prek が hook の `language: node` の隔離環境に commitlint を入れ (npm の `min-release-age` で公開から 7 日未満の版を入れない)、
  ルールは `.config/commitlint.config.mjs` です。CI の `pr-title / pr-title` job が、PR タイトル (squash merge の commit title) を同じ規則で検査します。
- [fnox](https://fnox.jdx.dev/): secret manager。`PASSWORD` を age で暗号化して `fnox.toml` に持ちます。`[daemon]` は解決済みの secret をメモリに
  キャッシュする daemon を有効化し、`idle_timeout` (12h) 無操作で終了させる設定です。

`.gitignore` はホワイトリスト方式 (`*` で全て無視し、`!` で許可したものだけを追跡する) です。
新しく追跡したいファイルを追加する場合は、対応する `!` の行を追記してください。

## mise.toml / mise.lock を手で変更するとき

`mise.toml` の `[tools]` を手で変更したら `mise lock` を実行して `mise.lock` を追従させ、両方を同じ commit に
含めます。`mise.lock` が古いか無いと、CI のツールの導入が失敗します。

## 依存関係の更新 (Renovate)

`.github/renovate.json` は [msageha/.github の preset](https://github.com/msageha/.github/blob/main/renovate-preset.json) を版を固定して参照し、このリポジトリ固有の設定だけを足しています。共通の挙動 (PR を作る時間帯・公開から 7 日の猶予・自動 merge の範囲) は [msageha/.github の README](https://github.com/msageha/.github#renovate-preset) にあります。

更新の PR は毎週日曜 9 時から月曜 9 時 (Asia/Tokyo) に作られ、版の更新は公開から 7 日たってから PR になります。major 以外の版の更新 (node・pnpm と Docker Hub のイメージを含む) は 1 つの PR にまとめ、CI が通れば Renovate が自動で merge します (`platformAutomerge: false`。GitHub の auto-merge は使いません)。脆弱性の alert による更新は 7 日を待たずに PR になり、人手でレビューして merge します。major は個別の PR で人手でレビューします。

このリポジトリで足している設定です。

- `api/uv.lock` と `web/pnpm-lock.yaml` の間接依存の作り直し (`lockFileMaintenance`)。7 日の猶予は `api/pyproject.toml` の `exclude-newer` と `web/pnpm-workspace.yaml` の `minimumReleaseAge` が守り、CI が通れば自動で merge します。
- 人手でレビューする PR (`non-major dependencies to review`) に分ける更新:
  - 版の変わらない digest の更新と pin。tag を別の commit や image に付け替えたとき (乗っ取られた action やイメージの公開を含む) にも起きるため。
  - GCR のベースイメージ (distroless)。Renovate の docker datasource が公開日時を取得できず、7 日の猶予を置けないため。
  - GitHub の tag で版を判定する更新 (workflow の action)。release も annotated tag も無い tag では tag が指す commit の日時を公開日時とみなし、古い commit に後から付けた tag が 7 日の猶予を満たしたとみなされるため。
- workflow の runner (`ubuntu-<版>` と `ubuntu-<版>-arm`) を x64 と arm64 で同じ版にそろえて更新する `customManagers`。
- `typescript` を 7 未満に留める (`astro check` が typescript 7 に対応していないため)。

次は Renovate の対象外で、手で書き換えます。

- Python の minor version (`api/.python-version`)。依存とツールが新しい minor に対応したのを確かめてから上げます (pyenv manager を無効にしています)。
- distroless の Debian の世代 (`Dockerfile` の `cc-debian13` のイメージ名)。

## CI

`.github/workflows/ci.yaml` と `pr-title.yaml` は pull request で次の job を並列に実行します。job の `name` が required status check の名前になり、[msageha/.github](https://github.com/msageha/.github) の reusable workflow を呼ぶ job は `<呼び出し側の job の name> / <本体の job の name>` になります。

- `prek`: `mise run pre-commit` で全ファイルに commit 時の hook (commit message と `no-commit-to-branch` を除く) を実行します。`lint` hook は `uv run --locked` で動くため、`api/uv.lock` と `api/pyproject.toml` の不整合もここで失敗します。
- `actions-lint / zizmor`・`actions-lint / arbitre`: zizmor と arbitre を online の検査込みで実行します (`reusable-actions-lint.yaml`)。
- `gitleaks / gitleaks`: コミット履歴全体のシークレットスキャン (`reusable-gitleaks.yaml`)。
- `pr-title / pr-title`: PR タイトルと、squash merge で付く ` (#<番号>)` を足したタイトルを、`.config/commitlint.config.mjs` の規則で検査します (`reusable-pr-title.yaml`)。
- `verify`: `mise run test` でテストを実行します。
- `image (amd64)` / `image (arm64)`: 各 arch の runner で `mise run check-image` を実行し、Docker イメージを build して read-only・capability なしで起動し、`/api/health` と web UI (`/static/`) が応答することを確かめます。

main への push では実行しません (main は PR 必須で、変更は PR の CI で検証してから merge されます)。workflow の外部依存 (`uses:`) は commit SHA で固定し、バージョンをコメントで併記します。CI が使う mise 本体の版は、各 job の `jdx/mise-action` の `version` (と reusable workflow の `mise-version`) で固定し、直前の `# renovate: depName=jdx/mise` を目印に Renovate が更新します。mise は `mise.toml` の `[tool_config] locked = true` により、`mise.lock` に無い版を入れません。

`.github/workflows/claude.yaml` (`@claude` のメンションへの応答) と `claude-sweep.yaml` (週次の差分レビュー) は、リポジトリの secret `CLAUDE_CODE_OAUTH_TOKEN` を使います。`claude setup-token` で発行した token を `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo msageha/tplink-deco-be85-api` で設定します (token は発行から 1 年で失効します)。

## GitHub リポジトリ設定

ファイルで管理できない設定で、[dope-corp/template の README](https://github.com/dope-corp/template#github-リポジトリ設定) の設定に、このリポジトリの job を足したものです。リポジトリの管理者が最初に一度だけ実行します (ruleset の `POST` は新規作成なので、既存の ruleset を変えるときは GitHub の画面か ruleset の ID を指定した `PUT` で行う)。issue・PR の雛形と `SECURITY.md` は、PR の雛形と `SECURITY.md` をアカウントの既定 ([msageha/.github](https://github.com/msageha/.github)) から使い、issue の雛形はこのリポジトリの `.github/ISSUE_TEMPLATE/` に置いています。

CI の job を足したり名前を変えたりしたら、ruleset の required status check と `.github/arbitre.yaml` の `required-checks` を job の名前に追従させます。登録は、その job を足した PR で check が成功したのを見てから、その PR を merge する前に行います (GitHub は、直近 7 日にリポジトリで成功した check を required checks の条件にする)。

```sh
REPO=msageha/tplink-deco-be85-api

# merge 方式: squash のみ / squash の commit title は PR タイトル / merge 後にブランチを削除 / wiki off
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "allow_merge_commit": false,
  "allow_rebase_merge": false,
  "allow_squash_merge": true,
  "squash_merge_commit_title": "PR_TITLE",
  "squash_merge_commit_message": "COMMIT_MESSAGES",
  "delete_branch_on_merge": true,
  "has_wiki": false
}
JSON

# main を PR 必須・CI 必須・squash merge 限定・force push / 削除禁止・linear history にする。
# リポジトリの管理者 (actor_id 5) は、PR の merge に限って条件を bypass できる
gh api -X POST "repos/$REPO/rulesets" --input - <<'JSON'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [{"actor_id": 5, "actor_type": "RepositoryRole", "bypass_mode": "pull_request"}],
  "conditions": {"ref_name": {"include": ["refs/heads/main"], "exclude": []}},
  "rules": [
    {"type": "deletion"},
    {"type": "non_fast_forward"},
    {"type": "required_linear_history"},
    {"type": "pull_request", "parameters": {
      "required_approving_review_count": 0,
      "dismiss_stale_reviews_on_push": false,
      "require_code_owner_review": false,
      "require_last_push_approval": false,
      "required_review_thread_resolution": false,
      "allowed_merge_methods": ["squash"]
    }},
    {"type": "required_status_checks", "parameters": {
      "do_not_enforce_on_create": false,
      "strict_required_status_checks_policy": false,
      "required_status_checks": [
        {"context": "prek", "integration_id": 15368},
        {"context": "actions-lint / zizmor", "integration_id": 15368},
        {"context": "actions-lint / arbitre", "integration_id": 15368},
        {"context": "gitleaks / gitleaks", "integration_id": 15368},
        {"context": "pr-title / pr-title", "integration_id": 15368},
        {"context": "verify", "integration_id": 15368},
        {"context": "image (amd64)", "integration_id": 15368},
        {"context": "image (arm64)", "integration_id": 15368}
      ]
    }}
  ]
}
JSON

# secret scanning と push protection を有効にし、脆弱性を非公開で報告してもらう
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": {"status": "enabled"},
    "secret_scanning_push_protection": {"status": "enabled"}
  }
}
JSON
gh api -X PUT "repos/$REPO/private-vulnerability-reporting"

# Actions: GitHub 公式・verified creator と、jdx/mise-action・anthropics/claude-code-action・msageha/.github の reusable workflow だけを許可し、SHA pin を必須にする
gh api -X PUT "repos/$REPO/actions/permissions" --input - <<'JSON'
{"enabled": true, "allowed_actions": "selected", "sha_pinning_required": true}
JSON
gh api -X PUT "repos/$REPO/actions/permissions/selected-actions" --input - <<'JSON'
{"github_owned_allowed": true, "verified_allowed": true, "patterns_allowed": ["jdx/mise-action@*", "anthropics/claude-code-action@*", "msageha/.github/.github/workflows/reusable-*@*"]}
JSON

# Dependabot: 脆弱性の alert だけを有効にする (Renovate が alert から 7 日を待たずに更新の PR を作る。security updates は使わない)
gh api -X PUT "repos/$REPO/vulnerability-alerts"
gh api -X DELETE "repos/$REPO/automated-security-fixes"
```
