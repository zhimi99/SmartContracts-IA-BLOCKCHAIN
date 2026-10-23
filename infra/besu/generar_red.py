#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["eth-keys==0.8.0", "eth-hash[pycryptodome]==0.8.0", "rlp==5.0.0"]
# ///
"""Genera la red Besu QBFT local: claves de 4 validadores, génesis, permisos y cuentas.

Uso: `uv run infra/besu/generar_red.py [--salida infra/besu/red] [--forzar]`

Todo se escribe en `infra/besu/red/`, que está en .gitignore: las claves nunca entran al repositorio.
"""

from __future__ import annotations

import argparse
import json
import secrets
import shutil
from dataclasses import dataclass
from pathlib import Path

import rlp
from eth_keys import keys

CHAIN_ID = 1337
VALIDADORES = 4
RED_DOCKER = "172.16.239"
"""Subred de docker-compose.yml; el nodo i tiene la IP .1{i}."""
PUERTO_P2P = 30303
CUENTAS = ("desplegador", "oraculo", "admin")
"""Únicas cuentas que pueden enviar transacciones (permisionamiento de cuentas, ADR 0006 y 0008)."""


@dataclass(frozen=True)
class Llave:
    privada: str
    publica: str
    direccion: str

    @classmethod
    def nueva(cls) -> Llave:
        privada = keys.PrivateKey(secrets.token_bytes(32))
        return cls(
            privada=privada.to_hex(),
            publica=privada.public_key.to_hex(),
            direccion=privada.public_key.to_checksum_address(),
        )


def extra_data_qbft(validadores: list[str]) -> str:
    """RLP([vanidad 32 bytes, validadores, voto vacío, ronda 0, sellos vacíos]), formato de Besu."""
    direcciones = [bytes.fromhex(v[2:]) for v in validadores]
    return "0x" + rlp.encode([b"\x00" * 32, direcciones, [], b"", []]).hex()


def enode(llave: Llave, indice: int) -> str:
    return f"enode://{llave.publica[2:]}@{RED_DOCKER}.1{indice}:{PUERTO_P2P}"


def genesis(validadores: list[Llave], cuentas: dict[str, Llave]) -> dict[str, object]:
    return {
        "config": {
            "chainId": CHAIN_ID,
            "berlinBlock": 0,
            "londonBlock": 0,
            "shanghaiTime": 0,
            "cancunTime": 0,
            "zeroBaseFee": True,
            "qbft": {"blockperiodseconds": 2, "epochlength": 30000, "requesttimeoutseconds": 4},
        },
        "nonce": "0x0",
        "timestamp": "0x0",
        "gasLimit": "0x1c9c380",
        "difficulty": "0x1",
        "mixHash": "0x63746963616c2062797a616e74696e65206661756c7420746f6c6572616e6365",
        "coinbase": "0x0000000000000000000000000000000000000000",
        # Gas gratuito (zeroBaseFee): el saldo solo sirve para herramientas que lo exigen.
        "alloc": {c.direccion[2:].lower(): {"balance": hex(10**24)} for c in cuentas.values()},
        "extraData": extra_data_qbft([v.direccion for v in validadores]),
    }


def permisos(validadores: list[Llave], cuentas: dict[str, Llave]) -> str:
    nodos = ",\n  ".join(f'"{enode(v, i)}"' for i, v in enumerate(validadores, start=1))
    direcciones = ",\n  ".join(f'"{c.direccion}"' for c in cuentas.values())
    return f"nodes-allowlist=[\n  {nodos}\n]\n\naccounts-allowlist=[\n  {direcciones}\n]\n"


def generar(salida: Path) -> None:
    validadores = [Llave.nueva() for _ in range(VALIDADORES)]
    cuentas = {nombre: Llave.nueva() for nombre in CUENTAS}

    salida.mkdir(parents=True)
    (salida / "genesis.json").write_text(json.dumps(genesis(validadores, cuentas), indent=2) + "\n")
    (salida / "permisos.toml").write_text(permisos(validadores, cuentas))
    (salida / "bootnode.txt").write_text(enode(validadores[0], 1) + "\n")
    for i, validador in enumerate(validadores, start=1):
        nodo = salida / f"nodo-{i}"
        nodo.mkdir()
        # Legible por el usuario del contenedor de Besu; es una red local de desarrollo.
        (nodo / "key").write_text(validador.privada[2:])
        (nodo / "direccion.txt").write_text(validador.direccion + "\n")

    lineas = [f"CHAIN_ID={CHAIN_ID}", f"BESU_BOOTNODE={enode(validadores[0], 1)}"]
    for nombre, cuenta in cuentas.items():
        lineas += [f"{nombre.upper()}_ADDRESS={cuenta.direccion}", f"{nombre.upper()}_KEY={cuenta.privada}"]
    lineas.append(f"BLOCKSCOUT_SECRET_KEY_BASE={secrets.token_hex(64)}")
    (salida / "red.env").write_text("\n".join(lineas) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--salida", type=Path, default=Path(__file__).parent / "red")
    parser.add_argument("--forzar", action="store_true", help="borra una red existente y genera otra")
    args = parser.parse_args()

    if args.salida.exists():
        if not args.forzar:
            raise SystemExit(f"{args.salida} ya existe; usa --forzar para regenerar (se pierde la cadena)")
        shutil.rmtree(args.salida)
    generar(args.salida)
    print(f"Red QBFT de {VALIDADORES} validadores generada en {args.salida}")


if __name__ == "__main__":
    main()
