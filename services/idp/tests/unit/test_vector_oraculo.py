"""Vector de prueba compartido con el oráculo (TypeScript): misma firma EIP-712 en ambos lenguajes.

El vector vive en `packages/api-contract/events/internos/ejemplos/oraculo.atestar-documento.json` y el
oráculo verifica la misma firma con viem. Si este test falla, el IDP y el oráculo dejaron de hablar igual.
"""

import json
from pathlib import Path

from eth_account import Account
from eth_account.messages import encode_typed_data
from eth_utils import keccak

from idp.infrastructure.firmante_eip712 import TIPOS_EIP712, dominio_eip712

VECTOR = (
    Path(__file__).parents[4]
    / "packages/api-contract/events/internos/ejemplos/oraculo.atestar-documento.json"
)
# Clave derivada de un texto público: solo firma este vector de prueba.
CUENTA_DE_PRUEBA = Account.from_key(keccak(text="gobernanza/vector-de-prueba/idp"))


def _mensaje(resultado: dict[str, int | str]) -> dict[str, int | bytes]:
    return {k: bytes.fromhex(v[2:]) if isinstance(v, str) else v for k, v in resultado.items()}


def test_el_vector_lo_firma_el_idp_con_su_formato() -> None:
    vector = json.loads(VECTOR.read_text())
    firmable = encode_typed_data(
        domain_data=dominio_eip712(1337),
        message_types=TIPOS_EIP712,
        message_data=_mensaje(vector["resultado"]),
    )
    assert vector["firmante"] == CUENTA_DE_PRUEBA.address
    assert "0x" + bytes(CUENTA_DE_PRUEBA.sign_message(firmable).signature).hex() == vector["firma"]
    assert Account.recover_message(firmable, signature=vector["firma"]) == vector["firmante"]
