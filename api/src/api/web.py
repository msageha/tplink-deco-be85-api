"""web UI (`web/` をビルドした静的ファイル) の配信。"""

import os
from collections.abc import MutableMapping
from pathlib import Path
from typing import Any, override

from fastapi import Response
from fastapi.staticfiles import StaticFiles

# `mise run build-web` と Docker の build が、web/ のビルド結果をここに置く。
_STATIC_DIR = Path(__file__).with_name("static")

# Astro は、名前に内容の hash を含むファイルをこのディレクトリに置く。
_HASHED_DIR = "_astro"

# 画面から実機の設定を変えられるので、別の origin のページに埋め込ませない (clickjacking)。
# Astro が各ページの <meta> に出す CSP では frame-ancestors を指定できないので、ヘッダで付ける。
_SECURITY_HEADERS = {
    "Content-Security-Policy": "frame-ancestors 'none'",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
}


class WebFiles(StaticFiles):
    """
    名前に内容の hash を含むファイルは中身が変わらないので、検証させずにキャッシュさせる。

    HTML などの hash を含まないファイルは、使うたびに検証させる。検証させないと、ビルドし直した後も
    ブラウザが古い HTML を使い、古い HTML が指す (ビルドで消えた) hash 付きのファイルを読めなくなる。
    """

    def __init__(self) -> None:
        super().__init__(directory=_STATIC_DIR, html=True)

    @override
    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: MutableMapping[str, Any],
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        hashed = self.get_path(scope).startswith(_HASHED_DIR + os.sep)
        cache_control = "max-age=31536000, immutable" if hashed else "no-cache"
        response.headers.update({"Cache-Control": cache_control, **_SECURITY_HEADERS})
        return response
