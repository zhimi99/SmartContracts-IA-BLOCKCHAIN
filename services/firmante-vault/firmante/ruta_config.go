package firmante

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"strings"

	"github.com/hashicorp/vault/sdk/framework"
	"github.com/hashicorp/vault/sdk/logical"
)

const entradaConfig = "config"

// Configuracion limita lo que puede firmar cualquier clave del montaje.
type Configuracion struct {
	ChainID int64 `json:"chain_id"`
	// Destinos permitidos en minúsculas; vacía, no se firma nada.
	Destinos []string `json:"destinos"`
	// Tope de gas por transacción; 0, sin tope.
	GasMaximo int64 `json:"gas_maximo"`
	// Tope de gas_price en wei, en decimal; vacío, sin tope.
	GasPriceMaximo string `json:"gas_price_maximo"`
}

func (c *Configuracion) permite(destino Direccion) bool {
	d := destino.String()
	for _, permitido := range c.Destinos {
		if permitido == d {
			return true
		}
	}
	return false
}

func rutaConfig(b *backend) *framework.Path {
	return &framework.Path{
		Pattern: "config",
		Fields: map[string]*framework.FieldSchema{
			"chain_id": {
				Type:        framework.TypeInt64,
				Description: "Cadena de las transacciones (EIP-155). Obligatorio en la primera escritura.",
			},
			"destinos": {
				Type:        framework.TypeCommaStringSlice,
				Description: "Contratos a los que se permite firmar, separados por comas (EAS y LeaseManager).",
			},
			"gas_maximo": {
				Type:        framework.TypeInt64,
				Description: "Gas máximo por transacción; 0, sin tope.",
			},
			"gas_price_maximo": {
				Type:        framework.TypeString,
				Description: "gas_price máximo en wei, en decimal; vacío o 0, sin tope.",
			},
		},
		Operations: map[logical.Operation]framework.OperationHandler{
			logical.ReadOperation:   &framework.PathOperation{Callback: b.leerConfig},
			logical.UpdateOperation: &framework.PathOperation{Callback: b.escribirConfig},
		},
		HelpSynopsis: "Límites de firma del montaje: cadena, destinos permitidos y topes de gas.",
	}
}

func (b *backend) configuracion(ctx context.Context, s logical.Storage) (*Configuracion, error) {
	entrada, err := s.Get(ctx, entradaConfig)
	if err != nil || entrada == nil {
		return nil, err
	}
	var c Configuracion
	if err := entrada.DecodeJSON(&c); err != nil {
		return nil, err
	}
	return &c, nil
}

func (b *backend) leerConfig(ctx context.Context, req *logical.Request, _ *framework.FieldData) (*logical.Response, error) {
	c, err := b.configuracion(ctx, req.Storage)
	if err != nil || c == nil {
		return nil, err
	}
	return &logical.Response{Data: map[string]interface{}{
		"chain_id":         c.ChainID,
		"destinos":         c.Destinos,
		"gas_maximo":       c.GasMaximo,
		"gas_price_maximo": c.GasPriceMaximo,
	}}, nil
}

func (b *backend) escribirConfig(ctx context.Context, req *logical.Request, d *framework.FieldData) (*logical.Response, error) {
	c, err := b.configuracion(ctx, req.Storage)
	if err != nil {
		return nil, err
	}
	if c == nil {
		c = &Configuracion{}
	}
	if v, ok := d.GetOk("chain_id"); ok {
		c.ChainID = v.(int64)
	}
	if v, ok := d.GetOk("destinos"); ok {
		destinos, err := normalizarDestinos(v.([]string))
		if err != nil {
			return logical.ErrorResponse(err.Error()), nil
		}
		c.Destinos = destinos
	}
	if v, ok := d.GetOk("gas_maximo"); ok {
		c.GasMaximo = v.(int64)
	}
	if v, ok := d.GetOk("gas_price_maximo"); ok {
		c.GasPriceMaximo = strings.TrimSpace(v.(string))
	}
	if err := c.validar(); err != nil {
		return logical.ErrorResponse(err.Error()), nil
	}

	entrada, err := logical.StorageEntryJSON(entradaConfig, c)
	if err != nil {
		return nil, err
	}
	return nil, req.Storage.Put(ctx, entrada)
}

func (c *Configuracion) validar() error {
	if c.ChainID <= 0 {
		return errors.New("chain_id debe ser un entero positivo")
	}
	if c.GasMaximo < 0 {
		return errors.New("gas_maximo no puede ser negativo")
	}
	if _, err := c.gasPriceMaximo(); err != nil {
		return err
	}
	return nil
}

// gasPriceMaximo devuelve nil si no hay tope.
func (c *Configuracion) gasPriceMaximo() (*big.Int, error) {
	if c.GasPriceMaximo == "" || c.GasPriceMaximo == "0" {
		return nil, nil
	}
	tope, ok := new(big.Int).SetString(c.GasPriceMaximo, 10)
	if !ok || tope.Sign() < 0 {
		return nil, fmt.Errorf("gas_price_maximo %q debe ser un entero decimal no negativo", c.GasPriceMaximo)
	}
	return tope, nil
}

func normalizarDestinos(textos []string) ([]string, error) {
	destinos := make([]string, 0, len(textos))
	for _, t := range textos {
		if strings.TrimSpace(t) == "" {
			continue
		}
		d, err := ParsearDireccion(t)
		if err != nil {
			return nil, err
		}
		destinos = append(destinos, d.String())
	}
	return destinos, nil
}
