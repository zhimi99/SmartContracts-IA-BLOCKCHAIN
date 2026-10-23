from __future__ import annotations

import pytest
from eth_account import Account

from idp.domain.errores import ExtraccionFallida


@pytest.fixture
def clave_privada() -> str:
    return str(Account.create().key.hex())


@pytest.fixture
def fallo() -> ExtraccionFallida:
    return ExtraccionFallida("simulado")
