# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# node と pnpm は、手元と CI と同じく mise.lock の版と配布物 (checksum で検証する) を mise で入れる。
# node の公式 image を使うと、Renovate が image の tag を mise.toml の node と別に選び (Docker Hub の tag は push し直す
# たびに公開日時が更新され、7 日の猶予の起点がずれる)、版が食い違う。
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
# astro build は API の型 (src/api/schema.d.ts) を読まないので、生成しない。
COPY web/ ./
RUN mise exec -- pnpm run build

FROM ghcr.io/astral-sh/uv:0.13.13-trixie-slim@sha256:30ec12669a921f9bc865bac187cd8fe402d9ef79f88a9d1c2caec8ab41af1705 AS builder

# distroless には Python 3.14 の image が無いので、uv が配布する Python を入れて runner へ同じパスで写す
# (venv の python は /python の下の実体を絶対パスの symlink で指す)。minor は api/.python-version、patch は uv の版で決まる。
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_INSTALL_DIR=/python \
    UV_PYTHON_PREFERENCE=only-managed

WORKDIR /app
COPY api/.python-version ./
# runner で使わないもの (tcl/tk・terminfo・pip 等と、python3.14 が static link しているので不要な libpython の
# 共有ライブラリ) を消す。インストール先は版と arch を名前に含むので glob で探す (cpython-3.14-linux-* は同じ実体への
# symlink)。削除はサイズのためだけなので、配布物から対象が無くなっても build を止めない (-f)。
RUN uv python install \
 && for p in /python/cpython-3.*.*-linux-*; do \
      test -d "$p" && rm -rf -- "$p"/include "$p"/share "$p"/lib/libpython*.so* "$p"/lib/pkgconfig \
        "$p"/lib/*tcl* "$p"/lib/tk* "$p"/lib/thread* \
        "$p"/bin/idle* "$p"/bin/pip* "$p"/bin/pydoc* "$p"/bin/python*-config \
        "$p"/lib/python3.*/site-packages/* "$p"/lib/python3.*/ensurepip "$p"/lib/python3.*/idlelib \
        "$p"/lib/python3.*/tkinter "$p"/lib/python3.*/lib-dynload/_tkinter* "$p"/lib/python3.*/turtledemo "$p"/lib/python3.*/config-*; \
    done

# package = false の virtual project なので依存だけが /app/.venv に入る。ソースは runner 側で COPY する。
COPY api/pyproject.toml api/uv.lock ./
RUN uv sync --locked --no-dev

# uv の Python は glibc と libgcc_s に動的リンクするので、それらを持つ cc を使う。
FROM gcr.io/distroless/cc-debian13:nonroot@sha256:46bae1955087b0be4992274c775bbc94896c664fad4a45c0ab0cbbb6d4cf47ea AS runner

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
