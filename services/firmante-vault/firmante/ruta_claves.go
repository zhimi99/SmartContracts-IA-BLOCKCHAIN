package firmante

import (
	"context"
	"encoding/hex"
	"fmt"
	"math/big"
	"time"

	"github.com/decred/dcrd/dcrec/secp256k1/v4"
	"github.com/hashicorp/vault/sdk/framework"
	"github.com/hashicorp/vault/sdk/logical"
)

const prefijoClaves = "claves/"

type claveGuardada struct {
	// Hexadecimal sin 0x. Vault la cifra con su barrera; nunca se devuelve.
	ClavePrivada string    `json:"clave_privada"`
	Direccion    string    `json:"direccion"`
	CreadaEn     time.Time `json:"creada_en"`
	Importada    bool      `json:"importada"`
}

func rutaListaClaves(b *backend) *framework.Path {
	return &framework.Path{
		Pattern: "claves/?$",
		Operations: map[logical.Operation]framework.OperationHandler{
			logical.ListOperation: &framework.PathOperation{Callback: b.listarClaves},
		},
		HelpSynopsis: "Lista las claves del montaje.",
	}
}

func rutaClave(b *backend) *framework.Path {
	return &framework.Path{
		Pattern: "claves/" + framework.GenericNameRegex("nombre"),
		Fields: map[string]*framework.FieldSchema{
			"nombre": {Type: framework.TypeString, Description: "Nombre de la clave."},
			"clave_privada": {
				Type: framework.TypeString,
				Description: "Opcional: clave 0x de 32 bytes que se importa en lugar de generar una nueva, " +
					"para conservar la cuenta del oráculo (solo el atestador original revoca en EAS).",
			},
		},
		ExistenceCheck: b.claveExiste,
		Operations: map[logical.Operation]framework.OperationHandler{
			logical.CreateOperation: &framework.PathOperation{Callback: b.crearClave},
			logical.UpdateOperation: &framework.PathOperation{Callback: b.crearClave},
			logical.ReadOperation:   &framework.PathOperation{Callback: b.leerClave},
			logical.DeleteOperation: &framework.PathOperation{Callback: b.eliminarClave},
		},
		HelpSynopsis: "Crea o importa una clave secp256k1 y devuelve su dirección; la clave nunca sale de Vault.",
	}
}

func rutaFirmar(b *backend) *framework.Path {
	return &framework.Path{
		Pattern: "claves/" + framework.GenericNameRegex("nombre") + "/firmar",
		Fields: map[string]*framework.FieldSchema{
			"nombre":    {Type: framework.TypeString, Description: "Nombre de la clave."},
			"chain_id":  {Type: framework.TypeInt64, Description: "Debe coincidir con el de config."},
			"nonce":     {Type: framework.TypeInt64, Description: "Nonce de la cuenta."},
			"gas":       {Type: framework.TypeInt64, Description: "Límite de gas."},
			"gas_price": {Type: framework.TypeString, Description: "Precio del gas en wei, en decimal."},
			"destino":   {Type: framework.TypeString, Description: "Contrato llamado; debe estar en config."},
			"data":      {Type: framework.TypeString, Default: "0x", Description: "Calldata 0x."},
		},
		Operations: map[logical.Operation]framework.OperationHandler{
			logical.UpdateOperation: &framework.PathOperation{Callback: b.firmar},
		},
		HelpSynopsis: "Firma una transacción legacy EIP-155 sin valor hacia un destino permitido.",
	}
}

func (b *backend) clave(ctx context.Context, s logical.Storage, nombre string) (*claveGuardada, error) {
	entrada, err := s.Get(ctx, prefijoClaves+nombre)
	if err != nil || entrada == nil {
		return nil, err
	}
	var c claveGuardada
	if err := entrada.DecodeJSON(&c); err != nil {
		return nil, err
	}
	return &c, nil
}

func (b *backend) claveExiste(ctx context.Context, req *logical.Request, d *framework.FieldData) (bool, error) {
	c, err := b.clave(ctx, req.Storage, d.Get("nombre").(string))
	return c != nil, err
}

func (b *backend) listarClaves(ctx context.Context, req *logical.Request, _ *framework.FieldData) (*logical.Response, error) {
	nombres, err := req.Storage.List(ctx, prefijoClaves)
	if err != nil {
		return nil, err
	}
	return logical.ListResponse(nombres), nil
}

func (b *backend) crearClave(ctx context.Context, req *logical.Request, d *framework.FieldData) (*logical.Response, error) {
	nombre := d.Get("nombre").(string)
	b.mu.Lock()
	defer b.mu.Unlock()

	existente, err := b.clave(ctx, req.Storage, nombre)
	if err != nil {
		return nil, err
	}
	if existente != nil {
		return logical.ErrorResponse("la clave %q ya existe y no se reemplaza; para rotarla cree otra con un nombre nuevo", nombre), nil
	}

	var privada *secp256k1.PrivateKey
	importada := false
	if texto, ok := d.GetOk("clave_privada"); ok && texto.(string) != "" {
		if privada, err = parsearClavePrivada(texto.(string)); err != nil {
			return logical.ErrorResponse(err.Error()), nil
		}
		importada = true
	} else if privada, err = secp256k1.GeneratePrivateKey(); err != nil {
		return nil, err
	}
	defer privada.Zero()

	guardada := claveGuardada{
		ClavePrivada: hex.EncodeToString(privada.Serialize()),
		Direccion:    DireccionDe(privada.PubKey()).String(),
		CreadaEn:     time.Now().UTC(),
		Importada:    importada,
	}
	entrada, err := logical.StorageEntryJSON(prefijoClaves+nombre, guardada)
	if err != nil {
		return nil, err
	}
	if err := req.Storage.Put(ctx, entrada); err != nil {
		return nil, err
	}
	b.Logger().Info("clave creada", "nombre", nombre, "direccion", guardada.Direccion, "importada", importada)
	return &logical.Response{Data: map[string]interface{}{"direccion": guardada.Direccion}}, nil
}

func (b *backend) leerClave(ctx context.Context, req *logical.Request, d *framework.FieldData) (*logical.Response, error) {
	c, err := b.clave(ctx, req.Storage, d.Get("nombre").(string))
	if err != nil || c == nil {
		return nil, err
	}
	return &logical.Response{Data: map[string]interface{}{
		"direccion": c.Direccion,
		"creada_en": c.CreadaEn.Format(time.RFC3339),
		"importada": c.Importada,
	}}, nil
}

func (b *backend) eliminarClave(ctx context.Context, req *logical.Request, d *framework.FieldData) (*logical.Response, error) {
	nombre := d.Get("nombre").(string)
	if err := req.Storage.Delete(ctx, prefijoClaves+nombre); err != nil {
		return nil, err
	}
	b.Logger().Warn("clave eliminada", "nombre", nombre)
	return nil, nil
}

func (b *backend) firmar(ctx context.Context, req *logical.Request, d *framework.FieldData) (*logical.Response, error) {
	nombre := d.Get("nombre").(string)
	config, err := b.configuracion(ctx, req.Storage)
	if err != nil {
		return nil, err
	}
	if config == nil {
		return logical.ErrorResponse("el montaje no está configurado: escriba config con chain_id y destinos"), nil
	}
	guardada, err := b.clave(ctx, req.Storage, nombre)
	if err != nil {
		return nil, err
	}
	if guardada == nil {
		return logical.ErrorResponse("la clave %q no existe", nombre), nil
	}

	tx, err := transaccionSolicitada(d, config)
	if err != nil {
		b.Logger().Warn("firma rechazada", "nombre", nombre, "motivo", err.Error())
		return logical.ErrorResponse(err.Error()), nil
	}
	privada, err := parsearClavePrivada("0x" + guardada.ClavePrivada)
	if err != nil {
		return nil, err
	}
	defer privada.Zero()
	firmada, err := Firmar(tx, privada)
	if err != nil {
		return logical.ErrorResponse(err.Error()), nil
	}

	b.Logger().Info("transacción firmada", "nombre", nombre, "destino", tx.Destino.String(), "nonce", tx.Nonce)
	return &logical.Response{Data: map[string]interface{}{
		"transaccion_firmada": "0x" + hex.EncodeToString(firmada.Serializada),
		"hash":                "0x" + hex.EncodeToString(firmada.Hash[:]),
		"direccion":           guardada.Direccion,
	}}, nil
}

// transaccionSolicitada valida la petición contra la configuración del montaje.
func transaccionSolicitada(d *framework.FieldData, c *Configuracion) (TransaccionLegacy, error) {
	var tx TransaccionLegacy
	if chainID := d.Get("chain_id").(int64); chainID != c.ChainID {
		return tx, fmt.Errorf("chain_id %d no es el configurado (%d)", chainID, c.ChainID)
	}
	nonce, gas := d.Get("nonce").(int64), d.Get("gas").(int64)
	if nonce < 0 {
		return tx, fmt.Errorf("nonce no puede ser negativo")
	}
	if gas <= 0 {
		return tx, fmt.Errorf("gas debe ser positivo")
	}
	if c.GasMaximo > 0 && gas > c.GasMaximo {
		return tx, fmt.Errorf("gas %d supera el máximo configurado (%d)", gas, c.GasMaximo)
	}
	gasPrice, ok := new(big.Int).SetString(d.Get("gas_price").(string), 10)
	if !ok || gasPrice.Sign() < 0 {
		return tx, fmt.Errorf("gas_price debe ser un entero decimal no negativo")
	}
	tope, err := c.gasPriceMaximo()
	if err != nil {
		return tx, err
	}
	if tope != nil && gasPrice.Cmp(tope) > 0 {
		return tx, fmt.Errorf("gas_price %s supera el máximo configurado (%s)", gasPrice, tope)
	}
	destino, err := ParsearDireccion(d.Get("destino").(string))
	if err != nil {
		return tx, err
	}
	if !c.permite(destino) {
		return tx, fmt.Errorf("el destino %s no está en la lista de destinos permitidos", destino)
	}
	data, err := parsearHex(d.Get("data").(string))
	if err != nil {
		return tx, fmt.Errorf("data: %w", err)
	}
	return TransaccionLegacy{
		Nonce:    uint64(nonce),
		GasPrice: gasPrice,
		Gas:      uint64(gas),
		Destino:  destino,
		Data:     data,
		ChainID:  big.NewInt(c.ChainID),
	}, nil
}

func parsearClavePrivada(texto string) (*secp256k1.PrivateKey, error) {
	b, err := parsearHex(texto)
	if err != nil || len(b) != 32 {
		return nil, fmt.Errorf("clave_privada debe ser 0x seguido de 32 bytes en hexadecimal")
	}
	var escalar secp256k1.ModNScalar
	if desborda := escalar.SetByteSlice(b); desborda || escalar.IsZero() {
		return nil, fmt.Errorf("clave_privada fuera del rango de secp256k1")
	}
	return secp256k1.NewPrivateKey(&escalar), nil
}
