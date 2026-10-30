# Firma del oráculo: custodia de la clave, operación y trabajo futuro

La cuenta del oráculo es la única que escribe on-chain (ADR 0008). Este documento describe cómo se protege su clave desde la versión 0.9.0 ([ADR 0021](../adr/0021-cuenta-del-oraculo-en-vault.md)), cómo se opera, qué falta para producción y qué queda como trabajo futuro con KMS y HSM en la nube.

## Modelo de amenazas

| Amenaza | Antes (clave en el entorno) | Con Vault y `firmante-eth` |
| --- | --- | --- |
| Lectura del entorno, `docker inspect` o volcado de memoria del oráculo | Se obtiene la clave para siempre | Se obtiene un token de 1 hora (máximo 4) o el `secret_id`, que solo sirven para firmar lo que el oráculo ya firma |
| Uso de la cuenta para transferir fondos o llamar otros contratos | Posible | El plugin solo firma transacciones sin valor hacia EAS y el `LeaseManager`, en la cadena configurada y con topes de gas |
| Uso silencioso de la cuenta | Sin rastro fuera de la cadena | Cada petición queda en la bitácora de auditoría de Vault |
| Exfiltración de la clave desde Vault | No aplica | La API no la devuelve. En disco está cifrada por la barrera de Vault, y con un sello HSM o KMS, además por el sello (*seal wrap*) |
| Vault comprometido o un intermediario que devuelve otra transacción | No aplica | El oráculo comprueba los campos y el firmante de cada transacción antes de difundirla |
| Operador que firma por su cuenta | No aplica | La política `admin-oraculo` no puede firmar, ni reemplazar o borrar claves |
| Binario del plugin sustituido | No aplica | Vault solo ejecuta el binario con el SHA-256 registrado. El directorio es de root y la imagen es inmutable |

Quedan fuera del alcance:

- un atacante con el token raíz de Vault o con los fragmentos de apertura;
- el compromiso del host de Vault con acceso a su memoria;
- las cuentas custodiadas de las partes, que siguen en la API (ADR 0018).

Las tres se tratan en el [trabajo futuro](#trabajo-futuro-kms-y-hsm).

## Componentes

```mermaid
flowchart LR
  subgraph oraculo ["Oráculo (apps/oracle)"]
    cuenta["CuentaOraculo<br/>simula, fija nonce y gas"] --> vaultacc["Cuenta de viem en Vault<br/>valida, pide la firma<br/>y verifica la respuesta"]
  end
  vaultacc -- "AppRole: token de 1 h<br/>POST oraculo-eth/claves/oraculo/firmar" --> plugin
  subgraph vault ["Vault 2.2.1 (infra/vault)"]
    plugin["Plugin firmante-eth<br/>chain_id, destinos, topes de gas<br/>secp256k1, RFC 6979"] --- barrera[("Almacenamiento cifrado<br/>por la barrera")]
    auditoria[("Bitácora de auditoría")]
  end
  cuenta -- "eth_sendRawTransaction" --> besu["Besu / anvil<br/>EAS, LeaseManager"]
```

## Uso

### Desarrollo con la clave local (por defecto)

Sin cambios: `ORACULO_FIRMANTE=local` (o sin definir) y `ORACULO_CLAVE_PRIVADA`.

### Desarrollo con Vault

```bash
infra/vault/vault.sh iniciar        # imagen con el plugin y contenedor en 127.0.0.1:8200
infra/vault/vault.sh inicializar    # inicializa (1 fragmento) y abre; los secretos quedan en infra/vault/.secretos
infra/vault/vault.sh configurar     # auditoría, plugin, límites (ORACULO_CHAIN_ID, ORACULO_EAS, ORACULO_LEASE_MANAGER), políticas, AppRole

# Conservar la cuenta actual (con rol ORACLE y sus atestaciones), sin dejarla en el historial del shell:
read -rs ORACULO_CLAVE_PRIVADA_IMPORTAR && export ORACULO_CLAVE_PRIVADA_IMPORTAR
infra/vault/vault.sh clave          # imprime la dirección; sin la variable crea una clave nueva
unset ORACULO_CLAVE_PRIVADA_IMPORTAR
```

En `.env` del oráculo se quita `ORACULO_CLAVE_PRIVADA` y se agrega:

```bash
ORACULO_FIRMANTE=vault
ORACULO_VAULT_ADDR=http://127.0.0.1:8200
ORACULO_VAULT_ROLE_ID=<contenido de infra/vault/.secretos/oraculo.role_id>
ORACULO_VAULT_SECRET_ID_ARCHIVO=infra/vault/.secretos/oraculo.secret_id
ORACULO_DIRECCION=<dirección que imprimió vault.sh clave>
```

Después de reiniciar el contenedor, Vault queda sellado. `infra/vault/vault.sh inicializar` lo vuelve a abrir.

### Rotación de la clave

1. Crear la nueva clave con otro nombre, sin borrar la anterior: `VAULT_CLAVE=oraculo-2 infra/vault/vault.sh clave`.
2. Agregar la ruta de la nueva clave a la política `oraculo` y conceder `ORACLE` a la nueva dirección en el `AccessManager`.
3. Cambiar `ORACULO_VAULT_CLAVE` y `ORACULO_DIRECCION`, y reiniciar el oráculo.
4. Mientras queden atestaciones vigentes de la cuenta anterior, conservar su clave: en EAS solo el atestador original revoca (ADR 0015).
5. Retirar `ORACLE` a la cuenta anterior cuando ya no firme nada nuevo.

### Si se filtra el `secret_id` o un token

- `vault write auth/approle/role/oraculo/secret-id-accessor/destroy secret_id_accessor=<accessor>` invalida el `secret_id`.
- `vault token revoke -accessor <accessor>` revoca un token.

Los *accessors* aparecen en la bitácora de auditoría. El daño posible está acotado por los límites del montaje.

## De desarrollo a producción

| Aspecto | Desarrollo (`infra/vault`) | Producción |
| --- | --- | --- |
| Transporte | Sin TLS, publicado solo en `127.0.0.1` | TLS 1.2+ con certificado propio; el oráculo confía en la CA con `NODE_EXTRA_CA_CERTS` |
| Almacenamiento | `file` en un volumen | Almacenamiento integrado (Raft) con 3 o 5 nodos |
| Apertura | Un fragmento en `.secretos/inicio.json` | Shamir 3 de 5 entre custodios distintos, o auto-unseal con KMS o HSM |
| Token raíz | Guardado para configurar | Se revoca tras configurar y se regenera con los fragmentos (`operator generate-root`) solo en emergencias |
| `secret_id` | Sin vencimiento | Con vencimiento, limitado a la red del oráculo (`secret_id_bound_cidrs`, `token_bound_cidrs`) y entregado por el orquestador |
| Memoria | `disable_mlock = true` | Swap desactivado en el host, o `IPC_LOCK` |
| Auditoría | Archivo en un volumen | Dos dispositivos (archivo y syslog o socket) enviados a un SIEM; Vault se bloquea si no puede auditar |
| Licencia | BSL 1.1 (uso interno) | La misma, o OpenBao (MPL 2.0), que acepta el mismo plugin |

## Trabajo futuro: KMS y HSM

La custodia en Vault cumple el objetivo de la tesis sin cuenta en la nube. La clave, sin embargo, existe en la memoria de Vault mientras firma. Un KMS o HSM la mantiene dentro de hardware validado (FIPS 140-2 o 140-3) y no se puede exportar. Estas son las vías, en orden de esfuerzo:

| Opción | secp256k1 | Qué cambia en el módulo | Comentario |
| --- | --- | --- | --- |
| **Auto-unseal de Vault con un KMS** | No se necesita | Solo `vault.hcl` (`seal "awskms"`, `"gcpckms"`, `"azurekeyvault"` o `"pkcs11"`) | La clave del oráculo sigue en Vault, pero la clave maestra queda en el KMS. Es el paso más barato hacia producción |
| **AWS KMS** (`ECC_SECG_P256K1`) | Sí | Un adaptador `crearCuentaKms` que firma el digest con `Sign` y calcula `v` probando las dos recuperaciones. `CuentaOraculo` no cambia | Pago por clave y por operación. Si no se importa la clave actual, el oráculo pasa a una cuenta nueva y se sigue la rotación |
| **Google Cloud KMS** (`EC_SIGN_SECP256K1_SHA256`, nivel HSM) | Sí | El mismo adaptador, con otro cliente | Igual que AWS |
| **Azure Key Vault Managed HSM** (`P-256K`) | Sí | El mismo adaptador | Igual que AWS |
| **HSM propio por PKCS#11** (YubiHSM 2, Thales Luna, AWS CloudHSM) | Según el modelo | Un adaptador PKCS#11, o Vault Enterprise con *managed keys* | Mayor costo y operación. Admite importar la clave actual en algunos modelos |
| **Varios firmantes (2 de 3) o MPC** | Sí | Contrato o cuenta inteligente que exija varias firmas (ADR 0008, mejora futura) | Elimina el punto único de confianza en el oráculo |

En todas las opciones el diseño ya preparado se mantiene:

- la cuenta es una cuenta de viem detrás de `CuentaOraculo`;
- el adaptador verifica cada transacción firmada;
- `ORACULO_FIRMANTE` elige el custodio sin tocar el dominio.

Los límites que hoy aplica el plugin (destinos, cadena, valor y gas) se llevarían a la política del KMS (condiciones de IAM) o a un firmante intermedio.

También queda pendiente llevar a Vault, o a un KMS, la semilla de las cuentas custodiadas y la clave maestra de cifrado de la API (`API_SEMILLA_CUSTODIA` y `API_CLAVE_MAESTRA`, ADR 0018).
