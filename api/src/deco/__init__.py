"""TP-Link Deco ローカル API クライアント。FastAPI 層には依存しない。"""

from deco.catalog import (
    LUCI_OPERATIONS,
    TMP_OPERATIONS,
    Effect,
    LuciOperation,
    TmpOperation,
)
from deco.client import DecoClient
from deco.exceptions import (
    DecoAuthError,
    DecoConnectionError,
    DecoError,
    DecoRequestTooLargeError,
    DecoSessionError,
)
from deco.tmp import TmpClient, TmpCredentials

__all__ = [
    "LUCI_OPERATIONS",
    "TMP_OPERATIONS",
    "DecoAuthError",
    "DecoClient",
    "DecoConnectionError",
    "DecoError",
    "DecoRequestTooLargeError",
    "DecoSessionError",
    "Effect",
    "LuciOperation",
    "TmpClient",
    "TmpCredentials",
    "TmpOperation",
]
