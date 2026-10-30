package firmante

import (
	"encoding/hex"
	"math/big"
	"strings"
	"testing"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
)

// Clave keccak256("gobernanza/vector-de-prueba/oraculo"), la convención de los vectores del repositorio.
const claveVector = "0x495bb2669de56854a7601861ecf1af1cbe49082dafafb88522c7e4779e3657a4"
const direccionVector = "0x4b0d38aab11ac07b1e533cef6d81cc505cb60ec4"

// Vectores generados con viem 2 (`privateKeyToAccount(...).signTransaction({ type: "legacy", ... })`): la firma
// del plugin debe ser idéntica byte a byte a la que el oráculo producía con la clave local.
var vectores = []struct {
	nombre  string
	tx      TransaccionLegacy
	data    string
	serial  string
	hashHex string
}{
	{
		nombre:  "transferencia vacía en Besu sin gas",
		tx:      TransaccionLegacy{Nonce: 0, GasPrice: big.NewInt(0), Gas: 21_000, ChainID: big.NewInt(1337)},
		data:    "0x",
		serial:  "0xf86180808252089442000000000000000000000000000000000000218080820a95a0aaacb44e15e3f584bf01148b4d86946115b1764266554eaf085165abdf7fc815a068051c47527c2c3c1b8b30c792ec14f07cf367e959e9affb5791698cd77b6911",
		hashHex: "0xa3cb8bac82b46464789be0f04bfd6f7b39237f30b117dec3caff56315010eae9",
	},
	{
		nombre:  "calldata de más de 55 bytes en anvil",
		tx:      TransaccionLegacy{Nonce: 7, GasPrice: big.NewInt(1_875_000_000), Gas: 250_000, ChainID: big.NewInt(31337)},
		data:    "0xf17325e7" + strings.Repeat("ab", 100),
		serial:  "0xf8cf07846fc23ac08303d090945fbdb2315678afecb367f032d93f642f64180aa380b868f17325e7abababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab82f4f5a08f5ba645a87dd5107379c47607ee7b02e28e77cfb874878065682d40445aa528a04e907cdc650f60980a5a99905e87e45d21ddab796611f6c99973e1c7cd4d6ca0",
		hashHex: "0x87285539c94b33c83bf3fc693e8ec54a1ad1aac623fcfdc58384b7a79d1660f3",
	},
	{
		nombre:  "byte único menor que 0x80 y nonce grande",
		tx:      TransaccionLegacy{Nonce: 1_234_567, GasPrice: big.NewInt(1_000_000_000_000), Gas: 3_000_000, ChainID: big.NewInt(2026)},
		data:    "0x00",
		serial:  "0xf86a8312d68785e8d4a51000832dc6c09400000000000000000000000000000000000000018000820ff7a053aa71e6fd4c5df8eb80170348e67e07039c874ca6be3730681cd127a35ba7b6a040d2f4d8108426832043467963821938e37afc3f32050a0c326fe0900c4c5e1f",
		hashHex: "0xb7e46668f12261d547eaabe819d14e478cf67198f13fc128a3d0c79398db06ce",
	},
}

var destinosVector = []string{
	"0x4200000000000000000000000000000000000021",
	"0x5FbDB2315678afecb367f032d93F642f64180aa3",
	"0x0000000000000000000000000000000000000001",
}

func claveDePrueba(t *testing.T) *secp256k1.PrivateKey {
	t.Helper()
	clave, err := parsearClavePrivada(claveVector)
	if err != nil {
		t.Fatal(err)
	}
	return clave
}

func TestFirmarCoincideConViem(t *testing.T) {
	clave := claveDePrueba(t)
	if got := DireccionDe(clave.PubKey()).String(); got != direccionVector {
		t.Fatalf("dirección %s, se esperaba %s", got, direccionVector)
	}
	for i, v := range vectores {
		t.Run(v.nombre, func(t *testing.T) {
			tx := v.tx
			destino, err := ParsearDireccion(destinosVector[i])
			if err != nil {
				t.Fatal(err)
			}
			tx.Destino = destino
			if tx.Data, err = parsearHex(v.data); err != nil {
				t.Fatal(err)
			}
			firmada, err := Firmar(tx, clave)
			if err != nil {
				t.Fatal(err)
			}
			if got := "0x" + hex.EncodeToString(firmada.Serializada); got != v.serial {
				t.Errorf("serializada\n got %s\nwant %s", got, v.serial)
			}
			if got := "0x" + hex.EncodeToString(firmada.Hash[:]); got != v.hashHex {
				t.Errorf("hash %s, se esperaba %s", got, v.hashHex)
			}
		})
	}
}

func TestFirmarRechazaCadenaYPrecioInvalidos(t *testing.T) {
	clave := claveDePrueba(t)
	casos := map[string]TransaccionLegacy{
		"sin chain_id":       {GasPrice: big.NewInt(0), Gas: 1},
		"chain_id cero":      {GasPrice: big.NewInt(0), Gas: 1, ChainID: big.NewInt(0)},
		"sin gas_price":      {Gas: 1, ChainID: big.NewInt(1)},
		"gas_price negativo": {GasPrice: big.NewInt(-1), Gas: 1, ChainID: big.NewInt(1)},
	}
	for nombre, tx := range casos {
		if _, err := Firmar(tx, clave); err == nil {
			t.Errorf("%s: se esperaba un error", nombre)
		}
	}
}

func TestRlpLargos(t *testing.T) {
	// Cadena de 56 bytes: primer largo que necesita prefijo largo (0xb8 0x38).
	if got := rlpBytes(make([]byte, 56))[:2]; got[0] != 0xb8 || got[1] != 56 {
		t.Errorf("prefijo %x", got)
	}
	// Cadena de 1024 bytes: largo en dos bytes (0xb9 0x04 0x00).
	if got := rlpBytes(make([]byte, 1024))[:3]; got[0] != 0xb9 || got[1] != 0x04 || got[2] != 0x00 {
		t.Errorf("prefijo %x", got)
	}
	if got := rlpBytes([]byte{0x80}); len(got) != 2 || got[0] != 0x81 {
		t.Errorf("0x80 debe llevar prefijo: %x", got)
	}
}

func TestParsearDireccionYClave(t *testing.T) {
	for _, malo := range []string{"", "4200000000000000000000000000000000000021", "0x42", "0xzz00000000000000000000000000000000000021"} {
		if _, err := ParsearDireccion(malo); err == nil {
			t.Errorf("%q: se esperaba un error", malo)
		}
	}
	n := "0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141" // orden de la curva
	for _, malo := range []string{"0x" + strings.Repeat("00", 32), n, "0x01", claveVector[2:]} {
		if _, err := parsearClavePrivada(malo); err == nil {
			t.Errorf("%q: se esperaba un error", malo)
		}
	}
}
