package firmante

import (
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/decred/dcrd/dcrec/secp256k1/v4/ecdsa"
	"golang.org/x/crypto/sha3"
)

// Direccion es una cuenta de Ethereum de 20 bytes.
type Direccion [20]byte

func (d Direccion) String() string { return "0x" + hex.EncodeToString(d[:]) }

// ParsearDireccion acepta una dirección 0x de 40 dígitos hexadecimales, con o sin mayúsculas.
func ParsearDireccion(texto string) (Direccion, error) {
	var d Direccion
	b, err := parsearHex(texto)
	if err != nil || len(b) != len(d) {
		return d, fmt.Errorf("%q no es una dirección 0x de 20 bytes", texto)
	}
	copy(d[:], b)
	return d, nil
}

// TransaccionLegacy es una transacción legacy con EIP-155, sin valor ni creación de contratos: lo único que
// firma el oráculo son llamadas a EAS y al LeaseManager (ADR 0014).
type TransaccionLegacy struct {
	Nonce    uint64
	GasPrice *big.Int
	Gas      uint64
	Destino  Direccion
	Data     []byte
	ChainID  *big.Int
}

// TransaccionFirmada es la transacción serializada en RLP, lista para eth_sendRawTransaction, y su hash.
type TransaccionFirmada struct {
	Serializada []byte
	Hash        [32]byte
}

// DireccionDe deriva la dirección de Ethereum de una clave pública secp256k1.
func DireccionDe(publica *secp256k1.PublicKey) Direccion {
	var d Direccion
	h := keccak256(publica.SerializeUncompressed()[1:])
	copy(d[:], h[12:])
	return d
}

// Firmar firma la transacción con RFC 6979 y S bajo (EIP-2), como viem y go-ethereum.
func Firmar(tx TransaccionLegacy, clave *secp256k1.PrivateKey) (TransaccionFirmada, error) {
	if tx.ChainID == nil || tx.ChainID.Sign() <= 0 {
		return TransaccionFirmada{}, errors.New("chain_id debe ser positivo")
	}
	if tx.GasPrice == nil || tx.GasPrice.Sign() < 0 {
		return TransaccionFirmada{}, errors.New("gas_price no puede ser negativo")
	}
	campos := [][]byte{
		rlpEntero(new(big.Int).SetUint64(tx.Nonce)),
		rlpEntero(tx.GasPrice),
		rlpEntero(new(big.Int).SetUint64(tx.Gas)),
		rlpBytes(tx.Destino[:]),
		rlpBytes(nil), // valor: siempre 0
		rlpBytes(tx.Data),
	}
	digest := keccak256(rlpLista(append(campos, rlpEntero(tx.ChainID), rlpBytes(nil), rlpBytes(nil))...))

	firma := ecdsa.SignCompact(clave, digest[:], false)
	recuperacion := int64(firma[0] - 27)
	v := new(big.Int).Add(new(big.Int).Lsh(tx.ChainID, 1), big.NewInt(35+recuperacion))
	r := new(big.Int).SetBytes(firma[1:33])
	s := new(big.Int).SetBytes(firma[33:65])

	serializada := rlpLista(append(campos, rlpEntero(v), rlpEntero(r), rlpEntero(s))...)
	return TransaccionFirmada{Serializada: serializada, Hash: keccak256(serializada)}, nil
}

func keccak256(datos []byte) [32]byte {
	var h [32]byte
	k := sha3.NewLegacyKeccak256()
	k.Write(datos)
	copy(h[:], k.Sum(nil))
	return h
}

// RLP mínimo (Ethereum Yellow Paper, apéndice B): solo cadenas de bytes y listas.

func rlpEntero(n *big.Int) []byte { return rlpBytes(n.Bytes()) }

func rlpBytes(b []byte) []byte {
	if len(b) == 1 && b[0] < 0x80 {
		return []byte{b[0]}
	}
	return append(rlpPrefijo(0x80, len(b)), b...)
}

func rlpLista(elementos ...[]byte) []byte {
	var cuerpo []byte
	for _, e := range elementos {
		cuerpo = append(cuerpo, e...)
	}
	return append(rlpPrefijo(0xc0, len(cuerpo)), cuerpo...)
}

func rlpPrefijo(base byte, largo int) []byte {
	if largo < 56 {
		return []byte{base + byte(largo)}
	}
	l := new(big.Int).SetInt64(int64(largo)).Bytes()
	return append([]byte{base + 55 + byte(len(l))}, l...)
}

func parsearHex(texto string) ([]byte, error) {
	t := strings.TrimSpace(texto)
	if !strings.HasPrefix(t, "0x") && !strings.HasPrefix(t, "0X") {
		return nil, fmt.Errorf("%q debe empezar por 0x", texto)
	}
	return hex.DecodeString(t[2:])
}
