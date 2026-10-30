package firmante

import (
	"context"
	"strings"
	"testing"

	"github.com/hashicorp/vault/sdk/logical"
)

const (
	eas          = "0x4200000000000000000000000000000000000021"
	leaseManager = "0x5FbDB2315678afecb367f032d93F642f64180aa3"
)

type entorno struct {
	t       *testing.T
	b       logical.Backend
	storage logical.Storage
}

func nuevoEntorno(t *testing.T) *entorno {
	t.Helper()
	b, err := Factory(context.Background(), logical.TestBackendConfig())
	if err != nil {
		t.Fatal(err)
	}
	return &entorno{t: t, b: b, storage: &logical.InmemStorage{}}
}

func (e *entorno) peticion(op logical.Operation, ruta string, datos map[string]interface{}) (*logical.Response, error) {
	e.t.Helper()
	req := &logical.Request{Operation: op, Path: ruta, Storage: e.storage, Data: datos}
	if op == logical.UpdateOperation {
		// Como Vault: en las rutas con comprobación de existencia, escribir algo que no existe es crear.
		hayComprobacion, existe, err := e.b.HandleExistenceCheck(context.Background(), req)
		if err != nil {
			e.t.Fatal(err)
		}
		if hayComprobacion && !existe {
			req.Operation = logical.CreateOperation
		}
	}
	return e.b.HandleRequest(context.Background(), req)
}

// ok exige una respuesta sin error y devuelve sus datos.
func (e *entorno) ok(op logical.Operation, ruta string, datos map[string]interface{}) map[string]interface{} {
	e.t.Helper()
	resp, err := e.peticion(op, ruta, datos)
	if err != nil || (resp != nil && resp.IsError()) {
		e.t.Fatalf("%s %s: %v %v", op, ruta, err, resp)
	}
	if resp == nil {
		return nil
	}
	return resp.Data
}

// falla exige una respuesta de error que contenga el texto.
func (e *entorno) falla(op logical.Operation, ruta string, datos map[string]interface{}, texto string) {
	e.t.Helper()
	resp, err := e.peticion(op, ruta, datos)
	mensaje := ""
	switch {
	case err != nil:
		mensaje = err.Error()
	case resp != nil && resp.IsError():
		mensaje = resp.Error().Error()
	default:
		e.t.Fatalf("%s %s: se esperaba un error con %q y respondió %v", op, ruta, texto, resp)
	}
	if !strings.Contains(mensaje, texto) {
		e.t.Fatalf("%s %s: error %q no contiene %q", op, ruta, mensaje, texto)
	}
}

func (e *entorno) configurar() {
	e.ok(logical.UpdateOperation, "config", map[string]interface{}{
		"chain_id": 31337, "destinos": eas + "," + leaseManager, "gas_maximo": 1_000_000, "gas_price_maximo": "2000000000",
	})
}

func solicitud(cambios map[string]interface{}) map[string]interface{} {
	datos := map[string]interface{}{
		"chain_id": 31337, "nonce": 7, "gas": 250_000, "gas_price": "1875000000", "destino": leaseManager,
		"data": "0xf17325e7" + strings.Repeat("ab", 100),
	}
	for k, v := range cambios {
		datos[k] = v
	}
	return datos
}

func TestConfigValidaYCombinaEscrituras(t *testing.T) {
	e := nuevoEntorno(t)
	if datos := e.ok(logical.ReadOperation, "config", nil); datos != nil {
		t.Fatalf("sin configurar debe responder vacío: %v", datos)
	}
	e.falla(logical.UpdateOperation, "config", map[string]interface{}{"destinos": eas}, "chain_id")
	e.falla(logical.UpdateOperation, "config", map[string]interface{}{"chain_id": 1, "destinos": "0x12"}, "dirección")
	e.falla(logical.UpdateOperation, "config", map[string]interface{}{"chain_id": 1, "gas_maximo": -1}, "gas_maximo")
	e.falla(logical.UpdateOperation, "config", map[string]interface{}{"chain_id": 1, "gas_price_maximo": "1e9"}, "gas_price_maximo")

	e.configurar()
	e.ok(logical.UpdateOperation, "config", map[string]interface{}{"gas_maximo": 0})
	datos := e.ok(logical.ReadOperation, "config", nil)
	destinos := datos["destinos"].([]string)
	if datos["chain_id"].(int64) != 31337 || datos["gas_maximo"].(int64) != 0 || len(destinos) != 2 ||
		destinos[1] != strings.ToLower(leaseManager) || datos["gas_price_maximo"] != "2000000000" {
		t.Fatalf("configuración inesperada: %v", datos)
	}
}

func TestClavesSeCreanSeImportanYNoSeReemplazan(t *testing.T) {
	e := nuevoEntorno(t)
	generada := e.ok(logical.UpdateOperation, "claves/oraculo", nil)["direccion"].(string)
	if _, err := ParsearDireccion(generada); err != nil {
		t.Fatal(err)
	}
	e.falla(logical.UpdateOperation, "claves/oraculo", map[string]interface{}{"clave_privada": claveVector}, "no se reemplaza")

	importada := e.ok(logical.UpdateOperation, "claves/migrada", map[string]interface{}{"clave_privada": claveVector})
	if importada["direccion"] != direccionVector {
		t.Fatalf("dirección importada %v", importada["direccion"])
	}
	e.falla(logical.UpdateOperation, "claves/mala", map[string]interface{}{"clave_privada": "0x01"}, "32 bytes")

	leida := e.ok(logical.ReadOperation, "claves/migrada", nil)
	if leida["direccion"] != direccionVector || leida["importada"] != true || leida["creada_en"] == "" {
		t.Fatalf("lectura inesperada: %v", leida)
	}
	if _, expuesta := leida["clave_privada"]; expuesta {
		t.Fatal("la lectura no debe devolver la clave privada")
	}
	lista := e.ok(logical.ListOperation, "claves/", nil)["keys"].([]string)
	if len(lista) != 2 {
		t.Fatalf("lista %v", lista)
	}

	e.ok(logical.DeleteOperation, "claves/oraculo", nil)
	if datos := e.ok(logical.ReadOperation, "claves/oraculo", nil); datos != nil {
		t.Fatalf("la clave eliminada sigue: %v", datos)
	}
}

func TestFirmarDevuelveLaTransaccionDeViem(t *testing.T) {
	e := nuevoEntorno(t)
	e.configurar()
	e.ok(logical.UpdateOperation, "claves/oraculo", map[string]interface{}{"clave_privada": claveVector})

	datos := e.ok(logical.UpdateOperation, "claves/oraculo/firmar", solicitud(nil))
	if datos["transaccion_firmada"] != vectores[1].serial || datos["hash"] != vectores[1].hashHex ||
		datos["direccion"] != direccionVector {
		t.Fatalf("firma inesperada: %v", datos)
	}

}

func TestFirmarAplicaLosLimitesDelMontaje(t *testing.T) {
	e := nuevoEntorno(t)
	e.ok(logical.UpdateOperation, "claves/oraculo", map[string]interface{}{"clave_privada": claveVector})
	e.falla(logical.UpdateOperation, "claves/oraculo/firmar", solicitud(nil), "no está configurado")

	e.configurar()
	casos := []struct {
		cambios map[string]interface{}
		texto   string
	}{
		{map[string]interface{}{"destino": "0x000000000000000000000000000000000000dEaD"}, "no está en la lista"},
		{map[string]interface{}{"destino": "dead"}, "dirección"},
		{map[string]interface{}{"chain_id": 1}, "chain_id 1 no es el configurado"},
		{map[string]interface{}{"gas": 1_000_001}, "supera el máximo"},
		{map[string]interface{}{"gas": 0}, "gas debe ser positivo"},
		{map[string]interface{}{"nonce": -1}, "nonce"},
		{map[string]interface{}{"gas_price": "2000000001"}, "supera el máximo"},
		{map[string]interface{}{"gas_price": "-5"}, "gas_price"},
		{map[string]interface{}{"gas_price": "0x10"}, "gas_price"},
		{map[string]interface{}{"data": "f17325e7"}, "data"},
	}
	for _, c := range casos {
		e.falla(logical.UpdateOperation, "claves/oraculo/firmar", solicitud(c.cambios), c.texto)
	}
	e.falla(logical.UpdateOperation, "claves/otra/firmar", solicitud(nil), "no existe")

	// Sin topes, el mismo gas pasa.
	e.ok(logical.UpdateOperation, "config", map[string]interface{}{"gas_maximo": 0, "gas_price_maximo": ""})
	e.ok(logical.UpdateOperation, "claves/oraculo/firmar", solicitud(map[string]interface{}{"gas": 1_000_001, "gas_price": "3000000000"}))
}
