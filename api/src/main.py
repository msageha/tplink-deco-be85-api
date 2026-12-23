import asyncio
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import timedelta

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from pydantic import ValidationError

from api import (
    ClientService,
    WebFiles,
    router,
    run_speedtests,
    ship_logs,
)
from deco import (
    DecoAuthError,
    DecoClient,
    DecoConnectionError,
    DecoError,
    DecoRequestTooLargeError,
    DecoTls,
    TmpClient,
    TmpCredentials,
)
from monitoring import (
    LokiClient,
    PrometheusClient,
    PrometheusConnectionError,
    PrometheusError,
)
from settings import settings


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    service = ClientService(
        DecoClient(
            settings.deco_host,
            password=settings.password,
            account=settings.account,
            tls=DecoTls(
                verify=settings.verify_ssl, cert_sha256=settings.deco_cert_sha256
            ),
            timeout=settings.timeout,
        )
    )
    tmp = ClientService(
        TmpClient(
            settings.deco_host,
            credentials=TmpCredentials(
                email=settings.tplink_email, password=settings.password
            ),
            port=settings.tmp_port,
            timeout=settings.timeout,
        )
    )
    app.state.deco = service
    app.state.tmp = tmp
    app.state.prometheus = (
        None
        if settings.prometheus_url is None
        else ClientService(
            PrometheusClient(str(settings.prometheus_url), timeout=settings.timeout)
        )
    )
    jobs: list[asyncio.Task[None]] = []
    if settings.loki_url is not None:
        loki = LokiClient(str(settings.loki_url), timeout=settings.timeout)
        interval = timedelta(seconds=settings.log_shipping_interval)
        jobs.append(
            asyncio.create_task(
                ship_logs(service, loki=loki, interval=interval), name="ship_logs"
            )
        )
    if settings.speedtest_interval is not None:
        interval = timedelta(seconds=settings.speedtest_interval)
        jobs.append(
            asyncio.create_task(
                run_speedtests(service, interval=interval), name="run_speedtests"
            )
        )
    try:
        yield
    finally:
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        await service.run(service.client.logout)
        await tmp.run(tmp.client.close)


app = FastAPI(
    title="Deco BE85 API",
    version="0.1.0",
    description="TP-Link Deco BE85 のローカル API をラップした監視・操作 API。",
    lifespan=lifespan,
    # 既定の /docs と /redoc は、版も中身も固定しない CDN の script を API と同じ origin で動かすので使わない。
    # /docs は下の swagger_ui が返し、web UI のビルドに含めた Swagger UI を読む。
    docs_url=None,
    redoc_url=None,
)
app.include_router(router)

_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


@app.middleware("http")
async def reject_cross_origin_writes(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # 本文の無い POST は CORS の preflight を経ないので、ブラウザは別のサイトのページからも送り、
    # 認証が無いのでそれだけでルーターを操作できる (CSRF。JSON の本文は Content-Type が JSON でないと受け付けない
    # ので preflight で止まる)。ブラウザは GET・HEAD 以外の要求に Origin を付けるので、要求先 (Host) と違う
    # origin からの状態を変える要求を拒む。Sec-Fetch-Site は平文 HTTP の LAN のアドレスへは付かないので使わない。
    # curl などのブラウザ以外の client は Origin を付けないので影響しない。
    origin = request.headers.get("origin")
    if (
        request.method not in _SAFE_METHODS
        and origin is not None
        # Origin は scheme://host[:port] だけの形なので、解析せずに host[:port] を取り出して比べる
        # (解析できない値も一致しないものとして拒む)。
        and origin.partition("://")[2] != request.headers.get("host")
    ):
        return JSONResponse(
            status_code=403,
            content={
                "detail": f"requests from origin {origin!r} that change state are not allowed"
            },
        )
    return await call_next(request)


@app.middleware("http")
async def no_store_api_responses(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # 応答はルーターの今の状態で、Wi-Fi などのパスワードやルーターの応答 (502 の detail) を含みうるので、
    # ブラウザや途中の中継に保存させない。例外の応答にも付けるため、route ではなくここで付ける。
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    return response


# 認証が無いので、攻撃者のドメインの名前を LAN のこのサーバーの IP に向ける DNS rebinding で、別のサイトのページから
# 同じ origin として読み書きされうる。そうした要求は Host が攻撃者のドメインになるので、知っている名前の Host だけを受ける。
# Origin と Host の照合 (reject_cross_origin_writes) は、両方が攻撃者のドメインになるこの経路を止められない。
# Starlette は後に登録した middleware を外側で動かすので、Origin の照合より後 (外側) に登録し、知らない名前の要求を先に断る。
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["localhost", "127.0.0.1", *settings.allowed_hosts],
    # 既定では www. の付く名前だけを許すと、付かない名前の要求を redirect で受ける。知らない名前は一律に断る。
    www_redirect=False,
)


@app.middleware("http")
async def add_security_headers(  # noqa: PLR0917 - Starlette が位置引数で呼ぶ
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    # web UI と /docs の Swagger UI からはルーターを操作できるので、別のサイトのページに埋め込ませない (clickjacking の防止)。
    # web UI の <meta> の CSP では frame-ancestors を指定できないので、ヘッダで付ける。
    # nosniff は、応答を Content-Type と違う種類 (JSON を script など) としてブラウザに解釈させない。
    # Starlette は後に登録した middleware を外側で動かすので、最後に登録し、ほかの middleware が返す応答にも付ける。
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


app.mount("/static", WebFiles())


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    _: Request, exc: RequestValidationError
) -> JSONResponse:
    # 既定の応答は各エラーに入力値を付け、Wi-Fi のパスワードなどを平文で返してしまうので除く。
    errors = [
        {key: value for key, value in error.items() if key != "input"}
        for error in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(errors)})


@app.exception_handler(ValidationError)
async def router_data_error_handler(_: Request, __: ValidationError) -> JSONResponse:
    # endpoint の中で検証するモデルはルーターの応答のモデルなので、失敗はルーターの不正な応答。
    # 例外の文字列には応答の値が入るので、detail には載せない。
    return JSONResponse(
        status_code=502,
        content={"detail": "Deco returned an unexpected response", "error_code": None},
    )


@app.exception_handler(DecoError)
async def deco_error_handler(_: Request, exc: DecoError) -> JSONResponse:
    if isinstance(exc, DecoAuthError):
        return JSONResponse(status_code=401, content={"detail": str(exc)})
    if isinstance(exc, DecoConnectionError):
        return JSONResponse(status_code=504, content={"detail": str(exc)})
    if isinstance(exc, DecoRequestTooLargeError):
        return JSONResponse(status_code=413, content={"detail": str(exc)})
    return JSONResponse(
        status_code=502, content={"detail": str(exc), "error_code": exc.error_code}
    )


@app.exception_handler(PrometheusConnectionError)
async def prometheus_connection_error_handler(
    _: Request, exc: PrometheusConnectionError
) -> JSONResponse:
    return JSONResponse(status_code=504, content={"detail": str(exc)})


@app.exception_handler(PrometheusError)
async def prometheus_error_handler(_: Request, exc: PrometheusError) -> JSONResponse:
    return JSONResponse(status_code=502, content={"detail": str(exc)})


@app.get("/", include_in_schema=False)
async def root() -> RedirectResponse:
    return RedirectResponse("/static/")


# FastAPI の既定の /docs と同じく HEAD も受ける。
@app.api_route("/docs", methods=["GET", "HEAD"], include_in_schema=False)
async def swagger_ui() -> HTMLResponse:
    return get_swagger_ui_html(
        openapi_url="/openapi.json",
        title=f"{app.title} - Swagger UI",
        swagger_js_url="/static/swagger-ui/swagger-ui-bundle.js",
        swagger_css_url="/static/swagger-ui/swagger-ui.css",
        swagger_favicon_url="/static/favicon.svg",
    )
