// Ejecutable del plugin firmante-eth que Vault arranca como proceso aparte (ADR 0021).
package main

import (
	"os"

	"github.com/hashicorp/go-hclog"
	"github.com/hashicorp/vault/sdk/plugin"
	"github.com/zhimi99/smartcontracts-ia-blockchain/services/firmante-vault/firmante"
)

func main() {
	if err := plugin.ServeMultiplex(&plugin.ServeOpts{BackendFactoryFunc: firmante.Factory}); err != nil {
		hclog.New(&hclog.LoggerOptions{}).Error("el plugin terminó con error", "error", err)
		os.Exit(1)
	}
}
