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
      exceptions.py    DecoError / DecoAuthError / DecoConnectionError
    api/             FastAPI 層
      routes.py        エンドポイント定義 (一覧の操作ごとの endpoint を含む)
      models.py        request / response モデル
      service.py       クライアントを lock + worker thread で直列実行する DecoService
      web.py           web UI の静的ファイルの配信 (キャッシュのヘッダ)
      static/          web UI のビルド結果 (mise run build-web が置く。追跡しない)
    settings.py      環境変数 (pydantic-settings)
    main.py          FastAPI アプリ、セキュリティヘッダ・API の応答の no-store・別の origin からの書き込みの拒否の middleware、例外 → HTTP status の対応
  tests/             e2e テスト (起動した API に、luci と TMP を模した fake の Deco をつないで HTTP で叩く)
web/
  astro.config.mjs   base (/static)・CSP・dev server の proxy
  src/
    pages/           ページ (1 ページ 1 ファイル。中身は components/ の React コンポーネント)
    components/      画面と共通の部品 (読み込みの状態の表示・確認のダイアログ)
    api/client.ts    API の呼び出しの失敗の扱いと、型の無い呼び出し。呼ぶ関数と型は API の OpenAPI から生成する (src/api/generated.ts)
    lib/             OpenAPI からの操作の一覧・表示の整形
```

`deco/` はプロトコル層 (暗号化・ログイン・通信・base64 名の復号)、`api/` は Web 層という
責務分離です。このうち、`deco/` から `api/`・`main.py`・`settings.py` への依存の禁止、`api/`・`deco/` の中の層の向き、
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
mise run pre-commit                      # pre-commit stage の hook を全追跡ファイルに対して実行する (CI の Run prek step と同じ)
mise exec -- gitleaks git --redact -v .  # コミット履歴全体のシークレットスキャン (CI の gitleaks job と同じ)
```

- [prek](https://github.com/j178/prek): pre-commit hook の実行基盤。hooks は `.pre-commit-config.yaml` で定義します。
  Python のファイルや設定が変わったとき、commit 時に `ruff-isort` / `ruff-format` hook が commit するファイルの
  import を並べ替えて整形し (未追跡のファイルは書き換えません)、`lint` hook が `mise run lint` を、push 時に `lint` hook と
  `test` hook が `mise run lint` / `mise run test` を実行するので、手元の `mise run` と同じ検査になります。hook は push する commit ではなく作業ツリーを検査する手元の事前検査で、push した変更の
  最終的な判定は PR の CI が行います。ファイルを書き換える hook (整形・README のタスク一覧の同期等) は commit 時だけに
  実行し、push 時は検査だけを行います (作業ツリーの次の作業のファイルを書き換えないため)。
  `web/` の変更では、commit 時に `format-web` hook が commit するファイルを biome で整形し、`lint-web` hook が `mise run lint-web` を実行します
  (web の型は API の OpenAPI から作るので、`api/src/` の変更でも `lint-web` を実行します)。
  ruff / ty / import-linter は `uv run --locked` で動かし、バージョンは `api/uv.lock` に一元化しています。
  main への commit と、競合の無い merge commit (pre-merge-commit) は `no-commit-to-branch` hook が止めます (main は PR 必須)。この hook は実際の commit 時だけに効かせ、
  検証用の `mise run pre-commit` では実行しません (main を checkout したままでも検証できるようにするため)。
- [import-linter](https://import-linter.readthedocs.io/): `api/pyproject.toml` の `[tool.importlinter]` の契約で、
  `deco` が `api`・`main`・`settings` に、`api` が `main` に依存しないこと、各パッケージ内の層の向き、`api` と `deco` の中で外部ライブラリ
  (fastapi・Crypto・requests) を直接 import できるモジュールと、`api`・`deco` が pydantic_settings を import しないことを検査します (`mise run lint` の中で実行)。
  `api/src` 直下の `main.py` と `settings.py` は package ではないので、自身の import は検査の対象外です。
- [dprint](https://dprint.dev/): json / markdown / toml / yaml / Dockerfile のフォーマッタ (`dprint-fmt` hook)。
  plugin の WASM URL は `dprint.json` に `url@sha256` の checksum 付きで pin します。`uv.lock` / `mise.lock` / `pnpm-lock.yaml` は対象外。
- [jactionlint](https://github.com/jdx/jactionlint): workflow の静的検査 (`jactionlint` hook)。全規則を有効にする
  `pedantic` profile で、warn・info の所見も失敗にし、ignore コメントと設定ファイルによる除外を効かせません。
  `run:` スクリプトの検査に [shellcheck](https://github.com/koalaman/shellcheck) を使い、ローカルと CI で結果が変わらないように mise で pin しています。
- [hadolint](https://github.com/hadolint/hadolint): `Dockerfile` の静的検査 (`hadolint` hook)。`.hadolint.yaml` で
  style を含む全 severity を失敗にし、ベースイメージの registry を docker.io / gcr.io に限り、
  OCI label (`org.opencontainers.image.source` / `licenses`) を必須にしています。Dockerfile 内の
  `# hadolint ignore=` は無効にしているので、除外が要るときは `.hadolint.yaml` の `ignored` に書きます。
- [typos](https://github.com/crate-ci/typos): 英単語の typo 検査 (`typos` hook)。`typos.toml` で綴りを米国英語に
  統一し、生成物の `uv.lock` / `mise.lock` / `pnpm-lock.yaml` を対象外にしています。誤検知は `typos.toml` の `[default.extend-words]`
  で単語ごとに、外部ツールの option 名のように綴りを変えられない識別子は `[default.extend-identifiers]` で識別子ごとに除外します。`[files] extend-exclude` でファイルごと外すのは、生成物のように中身を直せないファイルだけです。
- [zizmor](https://docs.zizmor.sh/): workflow と `.pre-commit-config.yaml` のセキュリティ監査。`zizmor` hook と
  `mise run zizmor` が同じ設定で実行し、false positive になりうるものを含む全 finding と、解析できない入力を
  失敗にします。GitHub API を使う online audit (impostor-commit 等) は、環境変数 `ZIZMOR_GITHUB_TOKEN` /
  `GH_TOKEN` / `GITHUB_TOKEN` のどれかに token があるときだけ走ります。token が無いと offline の audit だけで
  成功するため、CI の `prek` job は prek の前に token を渡した専用 step で実行します。ローカルで CI と同じ範囲を
  監査するには、`gh` にログインした状態で `ZIZMOR_GITHUB_TOKEN=$(gh auth token) mise run zizmor` を実行します。
  出力に `running in offline mode` の warning が出たら token が渡っておらず、online audit は走っていません。
  ignore コメントと設定ファイルによる除外を効かせないので (`--no-ignores --no-config`)、指摘は workflow を直して解消します。
- [gitleaks](https://github.com/gitleaks/gitleaks): シークレットスキャン。pre-commit hook (`gitleaks` hook) が
  staged 差分を、CI の `gitleaks` job がコミット履歴全体を対象にします。
- [commitlint](https://commitlint.js.org/): commit message を
  [Conventional Commits](https://www.conventionalcommits.org/) で検査する commit-msg hook (`commitlint` hook)。
  hook は `mise run commitlint` を呼び、依存は `tools/commitlint/pnpm-lock.yaml` で推移的な依存まで固定し、`tools/commitlint/pnpm-workspace.yaml` で web と同じく
  公開から 7 日未満の版を入れません。ルールは `tools/commitlint/commitlint.config.mjs`。CI の `prek` job が、依存と設定を `mise run commitlint --print-config` で確かめます。
- [fnox](https://fnox.jdx.dev/): secret manager。`PASSWORD` を age で暗号化して `fnox.toml` に持ちます。`[daemon]` は解決済みの secret をメモリに
  キャッシュする daemon を有効化し、`idle_timeout` (12h) 無操作で終了させる設定です。

`.gitignore` はホワイトリスト方式 (`*` で全て無視し、`!` で許可したものだけを追跡する) です。
新しく追跡したいファイルを追加する場合は、対応する `!` の行を追記してください。

## mise.toml / mise.lock を手で変更するとき

`mise.toml` の `[tools]` を手で変更したら `mise lock` を実行して `mise.lock` を追従させ、両方を同じ commit に
含めます。`mise.lock` が古いか無いと、CI のツールの導入が失敗します。

## 依存関係の更新 (Renovate)

`renovate.json` で以下を Renovate に任せています。

- `api/pyproject.toml` の依存バージョンと `api/uv.lock` の更新、`api/uv.lock` の週次再解決 (`lockFileMaintenance`)。
- `mise.toml` のバージョン bump と、それに伴う `mise.lock` の更新 (同じ PR で行われる)。`mise.toml` のツールは exact version
  なので、`mise.lock` の再解決 (`lockFileMaintenance`) は行いません。
- `web/package.json` の依存と `web/pnpm-lock.yaml`、`tools/commitlint/package.json` の依存と `tools/commitlint/pnpm-lock.yaml` の更新。
- workflow の `uses:` の commit SHA (バージョンはコメントで併記し、Renovate が両方を更新する) と runner (matrix の値を含む)、CI の mise 本体の版 (`ci.yaml` の `MISE_VERSION`。`Dockerfile` の mise の image と同じ版にする)。
- `dprint.json` の plugin URL と checksum (`customManagers`)。
- `Dockerfile` のベースイメージ。mise は tag (版) と digest、distroless は `nonroot` tag の digest を更新します。
  web UI と API の stage は node・pnpm・uv を `mise.lock` から入れるので、手元・CI・Docker の node・pnpm・uv は `mise.toml` の更新で揃って上がります。
  - イメージの Python の patch version (と Python に同梱の OpenSSL 等) は uv の版で決まり、新しい Python の配布物を収録した uv の版に
    上がったときに更新されます (uv の更新がいつも Python を変えるわけではありません)。
  - Renovate の docker datasource が公開日時を取得できるのは Docker Hub だけで、GCR の distroless は `minimumReleaseAge` を
    判定できません。distroless は、公開日時が無くても 7 日の猶予期間を置かずに更新を出します (`minimumReleaseAgeBehaviour: timestamp-optional`)。
  - distroless は、版の更新も人手でレビューする PR に入れ、自動マージしません。

次は Renovate の対象外で、手で書き換えます。

- Python の minor version (`api/.python-version`)。依存とツールが新しい minor に対応したのを確かめてから上げます
  (`renovate.json` で pyenv manager を無効にしています)。
- distroless の Debian の世代 (`Dockerfile` の `cc-debian13` のイメージ名)。

更新 PR は毎週月曜 9 時前 (Asia/Tokyo) にまとめて作られ、人手でレビューする PR (major と、digest・pin・GCR のベースイメージ・workflow の action・jactionlint の版の更新) への追加の更新もこの時間帯にだけ行います (脆弱性の alert による更新は除く。この更新は 7 日の猶予を置かずに出るので、自動マージせず人手でレビューします)。major 以外の版の更新 (node・pnpm と Docker Hub のイメージを含み、workflow の action・jactionlint を除く) は 1 つの PR に
集約し、`minimumReleaseAge` (7 日) 経過後、Renovate が全 status check の成功を確かめて自動マージします
(`platformAutomerge: false`。GitHub の auto-merge は使いません)。Renovate は CI の結果を PR を作った回より後の実行で確かめて merge するので、自動マージする PR は
この時間帯の外でも更新・merge します。版の変わらない digest の更新は、tag を別の commit や image に
付け替えたとき (乗っ取られた action やイメージの公開を含む) にも起きるので、参照を新しく固定する pin と、GCR のベースイメージの版の更新とともに
別の 1 つの PR にまとめ、人手でレビューします。workflow の action と mise の aqua backend のツール (jactionlint) は、Renovate が GitHub の tag で版を判定し、release も annotated tag も無い tag では tag が指す commit の日時を公開日時とみなします。古い commit に後から付けた tag は 7 日の猶予を満たしたとみなされるので、版の更新もこの PR に入れます。
major は個別 PR で人手レビューします。lock file maintenance の PR も CI が通れば自動マージします。7 日の猶予は
`api/pyproject.toml` の `exclude-newer` と、web と `tools/commitlint` の `pnpm-workspace.yaml` の `minimumReleaseAge` が守ります。

## CI

`.github/workflows/ci.yaml` は pull request 時に以下の job を並列実行します。job 名がそのまま
required status check の名前になります。

- `prek`: `mise.lock` 通りのツールで、まず online audit を含めた zizmor を token 付きで実行し、次に
  `.pre-commit-config.yaml` の pre-commit stage の hook を `mise run pre-commit` で全追跡ファイルに対して実行します。
  `lint` hook は `uv run --locked` で動くため、`api/uv.lock` と `api/pyproject.toml` の不整合もここで失敗します。
  最後に `mise run commitlint --print-config` で、commitlint の依存が lockfile どおりに入り、設定を解決できるかを確かめます。
- `gitleaks`: コミット履歴全体を対象にシークレットスキャンを行います。
- `verify`: `mise run test` でテストを実行します。
- `image (amd64)` / `image (arm64)`: 各 arch の runner で `mise run check-image` を実行し、Docker イメージを build して
  read-only・capability なしで起動し、`/api/health` と web UI (`/static/`) が応答することを確かめます。

main への push では実行しません (main は PR 必須で、変更は PR の CI で検証してから merge されます)。
workflow の外部依存 (`uses:`) は commit SHA で固定し、バージョンをコメントで併記します。
CI は mise を `MISE_LOCKED=1` で動かすので、mise がツールを入れるとき、runner のプラットフォームの URL と checksum が `mise.lock` に無ければ (`mise.lock` を消した場合も含めて) 失敗します。CI が使う mise 本体の版は、`ci.yaml` の `env` の `MISE_VERSION` で固定し、各 job の `jdx/mise-action` の `version` に渡します (Renovate が更新する)。

## GitHub リポジトリ設定

ファイルで管理できない設定です。リポジトリの管理者が最初に一度だけ実行します (ruleset の `POST` は新規作成なので、既存の ruleset を変えるときは GitHub の画面か ruleset の ID を指定した `PUT` で行う)。required status check には `ci.yaml` の job の `name` を書きます。

CI の job を足したり名前を変えたりしたら、ruleset の required status check を `ci.yaml` の job 名に追従させます。足した job は登録するまで必須になりません (Renovate の自動マージは、登録の有無によらず全 status check の成功を確かめます)。登録は、その job を足した PR で check が成功したのを見てから、その PR を merge する前に行います (GitHub は、直近 7 日にリポジトリで成功した check を required checks の条件にする)。名前を変えたときは旧名の check が報告されなくなり、merge が BLOCKED のままになります。

```sh
REPO=msageha/tplink-deco-be85-api

# merge 方式: squash のみ / squash タイトルは COMMIT_OR_PR_TITLE /
# merge 後にブランチ自動削除 / GitHub の auto-merge は使わない (Renovate が自分で merge する) / wiki off
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "allow_merge_commit": false,
  "allow_rebase_merge": false,
  "allow_squash_merge": true,
  "squash_merge_commit_title": "COMMIT_OR_PR_TITLE",
  "squash_merge_commit_message": "COMMIT_MESSAGES",
  "delete_branch_on_merge": true,
  "allow_auto_merge": false,
  "has_wiki": false
}
JSON

# main を PR 必須・CI green 必須 (base の最新を取り込んだ状態で)・会話の解決必須・squash merge 限定・force push / 削除禁止・linear history にする
gh api -X POST "repos/$REPO/rulesets" --input - <<'JSON'
{
  "name": "Protect main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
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
      "required_review_thread_resolution": true,
      "allowed_merge_methods": ["squash"]
    }},
    {"type": "required_status_checks", "parameters": {
      "do_not_enforce_on_create": false,
      "strict_required_status_checks_policy": true,
      "required_status_checks": [
        {"context": "prek", "integration_id": 15368},
        {"context": "gitleaks", "integration_id": 15368},
        {"context": "verify", "integration_id": 15368},
        {"context": "image (amd64)", "integration_id": 15368},
        {"context": "image (arm64)", "integration_id": 15368}
      ]
    }}
  ]
}
JSON

# secret scanning と push protection を有効にする。non-provider patterns は、個人の public リポジトリでは API が 200 を返しても有効にならない
gh api -X PATCH "repos/$REPO" --input - <<'JSON'
{
  "security_and_analysis": {
    "secret_scanning": {"status": "enabled"},
    "secret_scanning_push_protection": {"status": "enabled"}
  }
}
JSON

# Actions: GitHub 公式・verified creator と jdx/mise-action だけを許可し、SHA pin を必須にする
gh api -X PUT "repos/$REPO/actions/permissions" --input - <<'JSON'
{"enabled": true, "allowed_actions": "selected", "sha_pinning_required": true}
JSON
gh api -X PUT "repos/$REPO/actions/permissions/selected-actions" --input - <<'JSON'
{"github_owned_allowed": true, "verified_allowed": true, "patterns_allowed": ["jdx/mise-action@*"]}
JSON

# Dependabot: 脆弱性の alert だけを有効にする (更新の PR は Renovate が作るので security updates は使わない)
gh api -X PUT "repos/$REPO/vulnerability-alerts"
gh api -X DELETE "repos/$REPO/automated-security-fixes"
```
