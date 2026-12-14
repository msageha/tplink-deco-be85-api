"""web UI (`web/`) のビルド結果の配信。`mise run build-web` と Docker のビルドが static/ に置く。"""

import os
from pathlib import Path
from typing import override

from starlette.responses import Response
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

# Astro は、名前に内容の hash を含むファイルをこのディレクトリに置く。
_HASHED_DIR = "_astro"


class WebFiles(StaticFiles):
    """
    static/ の下のファイルを、キャッシュの有効期間を付けて返す。

    名前に内容の hash を含むファイルは中身が変わらないので、検証させずに 1 年使わせる。
    HTML などの hash を含まないファイルは、使うたびに検証させる。Cache-Control が無いと、
    ブラウザは Last-Modified からの経過時間で鮮度を推定して古い HTML を使い続け、
    ビルドし直した後に、古い HTML が指す (ビルドで消えた) hash 付きのファイルを読めなくなる。
    """

    def __init__(self) -> None:
        super().__init__(directory=Path(__file__).parent / "static", html=True)

    @override
    def file_response(
        self,
        full_path: str | os.PathLike[str],
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(
            full_path, stat_result, scope, status_code=status_code
        )
        hashed = self.get_path(scope).startswith(_HASHED_DIR + os.sep)
        response.headers["Cache-Control"] = (
            "max-age=31536000, immutable" if hashed else "no-cache"
        )
        return response
