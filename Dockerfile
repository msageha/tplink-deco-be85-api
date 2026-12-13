# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183

# node の版は mise.toml の node と揃える (mise run check-docker-pins が検査する)。
FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS web

# web/pnpm-lock.yaml は pnpm 自体を検証しないので、配布物を sha256 で固定する。版は mise.toml の pnpm と揃える (mise run check-docker-pins が検査する)。
# ADD は arch ごとに URL と sha256 が違うので両方を置き、ビルドする arch の方を PATH に足す
# (arch で選んだ stage から COPY する形は、hadolint が FROM・COPY --from の変数を検査できず失敗する)。
# pnpm の配布物は、実行ファイルと、同じディレクトリに置く dist/ からなるので、ディレクトリごと置く。
ADD --unpack=true --checksum=sha256:6b0aafd6ce9018203dc8121818f011f74a822dbc55c172f96061f67f9e0d2e0a \
    https://github.com/pnpm/pnpm/releases/download/v12.27.0/pnpm-linux-x64.tar.gz /opt/pnpm-amd64/
ADD --unpack=true --checksum=sha256:793a9f711e7fad7d13e2feacf2c561a18c86804d86e2cebc35a0d6f036733f8a \
    https://github.com/pnpm/pnpm/releases/download/v12.27.0/pnpm-linux-arm64.tar.gz /opt/pnpm-arm64/
ARG TARGETARCH
# astro は、既定では利用状況を telemetry.astro.build へ送る。
ENV PATH=/opt/pnpm-${TARGETARCH}:${PATH} \
    ASTRO_TELEMETRY_DISABLED=1

WORKDIR /web
COPY web/package.json web/pnpm-lock.yaml web/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
# astro build は API の型 (src/lib/schema.d.ts) を読まないので、生成しない。
COPY web/ ./
RUN pnpm run build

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
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
