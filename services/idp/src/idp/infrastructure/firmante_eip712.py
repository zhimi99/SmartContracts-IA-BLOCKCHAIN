"""Firma EIP-712 del resultado (ADR 0007). El oráculo verifica esta firma antes de atestar en EAS.

Los campos coinciden con el esquema EAS `DocumentoValidado(bytes32 docHash, uint8 tipo, uint16 score,
bytes32 modelVersion)` más la decisión y la fecha de emisión, que el oráculo usa para no atestar
resultados vencidos o en revisión.
"""

from __future__ import annotations

from typing import Any

from eth_account import Account
from eth_account.messages import encode_typed_data

from idp.domain.modelos import ResultadoFirmado, ResultadoValidacion

TIPOS_EIP712: dict[str, list[dict[str, str]]] = {
    "ResultadoValidacion": [
        {"name": "docHash", "type": "bytes32"},
        {"name": "tipo", "type": "uint8"},
        {"name": "score", "type": "uint16"},
        {"name": "modelVersion", "type": "bytes32"},
        {"name": "decision", "type": "uint8"},
        {"name": "emitidoEn", "type": "uint64"},
    ]
}


def a_bytes32(texto: str) -> bytes:
    codificado = texto.encode("utf-8")
    if len(codificado) > 32:
        raise ValueError(f"modelVersion supera 32 bytes: {texto!r}")
    return codificado.ljust(32, b"\0")


def dominio_eip712(chain_id: int) -> dict[str, Any]:
    return {"name": "GobernanzaIDP", "version": "1", "chainId": chain_id}


def mensaje_eip712(resultado: ResultadoValidacion) -> dict[str, Any]:
    return {
        "docHash": resultado.doc_hash,
        "tipo": resultado.tipo.codigo,
        "score": resultado.score_bps,
        "modelVersion": a_bytes32(resultado.model_version),
        "decision": resultado.decision.codigo,
        "emitidoEn": int(resultado.emitido_en.timestamp()),
    }


def _codificar(resultado: ResultadoValidacion, chain_id: int) -> Any:
    return encode_typed_data(
        domain_data=dominio_eip712(chain_id),
        message_types=TIPOS_EIP712,
        message_data=mensaje_eip712(resultado),
    )


class FirmanteEip712:
    def __init__(self, clave_privada: str, chain_id: int) -> None:
        self._cuenta = Account.from_key(clave_privada)
        self._chain_id = chain_id

    @property
    def direccion(self) -> str:
        return str(self._cuenta.address)

    def firmar(self, resultado: ResultadoValidacion) -> ResultadoFirmado:
        firmado = self._cuenta.sign_message(_codificar(resultado, self._chain_id))
        return ResultadoFirmado(
            resultado=resultado, firma="0x" + bytes(firmado.signature).hex(), firmante=self.direccion
        )


def recuperar_firmante(resultado: ResultadoValidacion, firma: str, chain_id: int) -> str:
    """Dirección que firmó el resultado; misma verificación que hará el oráculo con viem."""
    return str(Account.recover_message(_codificar(resultado, chain_id), signature=firma))
