# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# node・pnpm・uv は、手元と CI と同じく mise.lock の版と配布物 (checksum で検証する) を mise で入れる。
# 各ツールの公式 image を使うと、Renovate が image の tag を mise.toml と別に選び (registry ごとに公開日時の取り方が
# 違い、7 日の猶予の起点がずれる)、版が食い違う。
# mise 本体の版は、Renovate が ci.yaml の MISE_VERSION もこの image の tag から選んで揃える (renovate.json)。
# 共通の stage から FROM すると、hadolint がその stage を最終の image とみなして LABEL を求めるので、stage ごとに書く。
FROM jdxcode/mise:2026.12.6-debian@sha256:77e96cc1a2cb0c200de89e4a1377d7818c492f87a35dad9f3f37a2e71defa251 AS builder

# distroless には Python 3.14 の image が無いので、uv が配布する Python を入れて runner へ同じパスで写す
# (venv の python は /python の下の実体を絶対パスの symlink で指す)。minor は api/.python-version、patch は uv の版で決まる。
# mise.toml のほかのツールと postinstall の hook (pnpm と git hooks を使う) は API の build に要らないので使わない。
ENV MISE_ENABLE_TOOLS=uv \
    MISE_LOCKED=1 \
    MISE_NO_HOOKS=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_INSTALL_DIR=/python \
    UV_PYTHON_PREFERENCE=only-managed

WORKDIR /app
COPY mise.toml mise.lock api/.python-version ./
RUN mise trust && mise install
# runner で使わないもの (tcl/tk・terminfo・pip 等と、python3.14 が static link しているので不要な libpython の
# 共有ライブラリ) を消す。インストール先は版と arch を名前に含むので glob で探す (cpython-3.14-linux-* は同じ実体への
# symlink)。削除はサイズのためだけなので、配布物から対象が無くなっても build を止めない (-f)。
RUN mise exec -- uv python install --no-bin \
 && for p in /python/cpython-3.*.*-linux-*; do \
      test -d "$p" && rm -rf -- "$p"/include "$p"/share "$p"/lib/libpython*.so* "$p"/lib/pkgconfig \
        "$p"/lib/*tcl* "$p"/lib/tk* "$p"/lib/thread* \
        "$p"/bin/idle* "$p"/bin/pip* "$p"/bin/pydoc* "$p"/bin/python*-config \
        "$p"/lib/python3.*/site-packages/* "$p"/lib/python3.*/ensurepip "$p"/lib/python3.*/idlelib \
        "$p"/lib/python3.*/tkinter "$p"/lib/python3.*/lib-dynload/_tkinter* "$p"/lib/python3.*/turtledemo "$p"/lib/python3.*/config-*; \
    done

# package = false の virtual project なので依存だけが /app/.venv に入る。ソースは runner 側で COPY する。
COPY api/pyproject.toml api/uv.lock ./
RUN mise exec -- uv sync --locked --no-dev

# web の stage が生成する API のクライアントのための OpenAPI。生成は Deco に接続しないが、settings は import 時に
# 必須の環境変数を検証するので、ダミーの値を渡す。main は /static/ で配信する src/api/static を import 時に
# 要求する。中身は web の stage が build して runner に置くので、ここでは空のディレクトリを作る。
COPY api/src ./src
RUN mkdir -p src/api/static \
 && PASSWORD=dummy TPLINK_EMAIL=dummy@example.com DECO_HOST=http://192.0.2.1 PYTHONPATH=src .venv/bin/python \
      -c 'import json, sys; from main import app; json.dump(app.openapi(), sys.stdout)' > openapi.json

FROM jdxcode/mise:2026.12.6-debian@sha256:77e96cc1a2cb0c200de89e4a1377d7818c492f87a35dad9f3f37a2e71defa251 AS web

# mise.toml のほかのツールと postinstall の hook (uv と git hooks を使う) は web の build に要らないので使わない。
ENV MISE_ENABLE_TOOLS=node,pnpm \
    MISE_LOCKED=1 \
    MISE_NO_HOOKS=1
WORKDIR /web
COPY mise.toml mise.lock ./
RUN mise trust && mise install
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN mise exec -- pnpm install --frozen-lockfile
COPY web/ ./
# web UI が API を呼ぶ関数と型 (src/api/generated.ts) は追跡しないので、builder が API のアプリから作った OpenAPI から
# mise run openapi-client と同じ設定 (orval.config.ts) で生成する。
COPY --from=builder /app/openapi.json ./
RUN mise exec -- pnpm exec orval --fail-on-warnings \
 && mise exec -- pnpm run build

# uv の Python は glibc と libgcc_s に動的リンクするので、それらを持つ cc を使う。
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:147226966a55b5d45e282d5c504872f2b0abcc2ef2a3a7eba44f8e175f872bdd AS runner

LABEL org.opencontainers.image.source="https://github.com/msageha/tplink-deco-be85-api" \
      org.opencontainers.image.licenses="GPL-3.0-or-later"

WORKDIR /app
COPY --from=builder /python /python
COPY --from=builder /app/.venv /app/.venv
COPY api/src /app/src
COPY --from=web /web/dist/ /app/src/api/static/

ENV PATH="/app/.venv/bin:${PATH}" \
    PYTHONPATH=/app/src \
    PYTHONUNBUFFERED=1

# base の nonroot tag も UID 65532 だが、digest を取り違えても root で動かないよう明示する。
# 数値にすると実行環境側 (Kubernetes の runAsNonRoot 等) が非 root を検証できる。
USER 65532
EXPOSE 8000

# PASSWORD・TPLINK_EMAIL・DECO_HOST (必須) はイメージに含めず、実行時に環境変数で渡す。
# ルーターのセッションを使う呼び出しの直列化はプロセスの中でしか効かないので、
# uvicorn が WEB_CONCURRENCY から worker を増やさないよう 1 に固定する。
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
