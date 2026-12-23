class DecoError(Exception):
    """ルーターとの通信・応答の失敗。error_code はルーターが返した値 (無ければ None)。"""

    def __init__(self, message: str, *, error_code: int | None = None) -> None:
        super().__init__(message)
        self.error_code = error_code


class DecoAuthError(DecoError):
    """ログイン失敗。"""


class DecoSessionError(DecoError):
    """再ログインしたセッションもルーターに拒まれた。"""


class DecoConnectionError(DecoError):
    """ルーターへ到達できない (タイムアウト・接続拒否・証明書の不一致など)。"""


class DecoRequestTooLargeError(DecoError):
    """要求がルーターのプロトコルで送れる大きさを超える。"""
