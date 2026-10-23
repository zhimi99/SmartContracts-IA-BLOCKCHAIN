import pytest
from eth_keys import keys
from eth_utils import keccak

from idp.domain.modelos import Decision, ResultadoValidacion, TipoDocumento
from idp.infrastructure.firmante_eip712 import (
    FirmanteEip712,
    a_bytes32,
    dominio_eip712,
    mensaje_eip712,
)
from tests.apoyo import AHORA


def _resultado() -> ResultadoValidacion:
    return ResultadoValidacion(
        doc_hash=bytes(range(32)),
        tipo=TipoDocumento.ROL_DE_PAGOS,
        decision=Decision.APROBADO,
        score=0.9512,
        hallazgos=(),
        campos={},
        model_version="claude-opus-5-5/p1",
        emitido_en=AHORA,
    )


def test_mensaje_usa_los_codigos_on_chain() -> None:
    mensaje = mensaje_eip712(_resultado())
    assert mensaje["tipo"] == 3
    assert mensaje["decision"] == 1
    assert mensaje["score"] == 9512
    assert mensaje["modelVersion"] == b"claude-opus-5-5/p1".ljust(32, b"\0")
    assert mensaje["emitidoEn"] == int(AHORA.timestamp())


def test_codigos_de_tipo_y_decision_son_estables() -> None:
    # Cambiar este orden rompe atestaciones ya emitidas: solo se agregan valores al final.
    assert [t.codigo for t in TipoDocumento] == [1, 2, 3, 4, 5]
    assert [Decision.APROBADO.codigo, Decision.REVISION_HUMANA.codigo, Decision.RECHAZADO.codigo] == [1, 2, 3]


def test_digest_sigue_el_estandar_eip712(clave_privada: str) -> None:
    """Recalcula el digest a mano (\\x19\\x01 ‖ domainSeparator ‖ hashStruct) para fijar el formato."""
    r = _resultado()
    tipo_dominio = keccak(text="EIP712Domain(string name,string version,uint256 chainId)")
    separador = keccak(
        tipo_dominio + keccak(text="GobernanzaIDP") + keccak(text="1") + (1337).to_bytes(32, "big")
    )
    tipo_struct = keccak(
        text="ResultadoValidacion(bytes32 docHash,uint8 tipo,uint16 score,bytes32 modelVersion,"
        "uint8 decision,uint64 emitidoEn)"
    )
    m = mensaje_eip712(r)
    hash_struct = keccak(
        tipo_struct
        + m["docHash"]
        + m["tipo"].to_bytes(32, "big")
        + m["score"].to_bytes(32, "big")
        + m["modelVersion"]
        + m["decision"].to_bytes(32, "big")
        + m["emitidoEn"].to_bytes(32, "big")
    )
    digest = keccak(b"\x19\x01" + separador + hash_struct)

    firmado = FirmanteEip712(clave_privada, 1337).firmar(r)
    firma = bytes.fromhex(firmado.firma[2:])
    vrs = keys.Signature(firma[:64] + bytes([firma[64] - 27]))
    assert vrs.recover_public_key_from_msg_hash(digest).to_checksum_address() == firmado.firmante
    assert dominio_eip712(1337) == {"name": "GobernanzaIDP", "version": "1", "chainId": 1337}


def test_a_bytes32_rechaza_textos_largos() -> None:
    assert a_bytes32("") == b"\0" * 32
    with pytest.raises(ValueError, match="32 bytes"):
        a_bytes32("á" * 17)  # 34 bytes en UTF-8
