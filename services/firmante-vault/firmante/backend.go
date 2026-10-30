// Package firmante es un motor de secretos de Vault que guarda claves secp256k1 y firma con ellas transacciones
// de Ethereum sin exportarlas (ADR 0021). Vault Transit no ofrece secp256k1.
//
// Rutas, relativas al punto de montaje:
//
//	config                   chain_id, destinos permitidos y topes de gas (administración)
//	claves/                  lista las claves
//	claves/<nombre>          crea o importa una clave, lee su dirección, la elimina; nunca la devuelve
//	claves/<nombre>/firmar   firma una transacción legacy EIP-155 hacia un destino permitido (oráculo)
package firmante

import (
	"context"
	"strings"
	"sync"

	"github.com/hashicorp/vault/sdk/framework"
	"github.com/hashicorp/vault/sdk/logical"
)

const ayuda = `
Firma transacciones de Ethereum con claves secp256k1 que no salen de Vault.

Solo firma transacciones legacy EIP-155 sin valor, para el chain_id configurado y hacia los contratos de la
lista de destinos. Así, quien obtenga el token del oráculo no puede transferir fondos ni llamar otros
contratos con su cuenta.
`

type backend struct {
	*framework.Backend
	// Serializa la creación de claves: dos escrituras simultáneas no deben producir dos claves.
	mu sync.Mutex
}

// Factory crea el backend; Vault la invoca al montar el motor.
func Factory(ctx context.Context, conf *logical.BackendConfig) (logical.Backend, error) {
	b := nuevo()
	if err := b.Setup(ctx, conf); err != nil {
		return nil, err
	}
	return b, nil
}

func nuevo() *backend {
	b := &backend{}
	b.Backend = &framework.Backend{
		Help:        strings.TrimSpace(ayuda),
		BackendType: logical.TypeLogical,
		PathsSpecial: &logical.Paths{
			// Con un sello capaz (HSM o KMS), Vault cifra además estas entradas con el sello.
			SealWrapStorage: []string{prefijoClaves},
		},
		Paths: []*framework.Path{
			rutaConfig(b),
			rutaListaClaves(b),
			rutaFirmar(b),
			rutaClave(b),
		},
	}
	return b
}
