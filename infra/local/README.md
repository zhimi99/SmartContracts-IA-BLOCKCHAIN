# Pila local de punta a punta

Levanta el módulo completo en un equipo de desarrollo para probarlo con documentos y usuarios de prueba:

- Supabase local (Auth y Storage);
- la API (NestJS);
- el motor IDP con IA real (Claude u Ollama);
- el oráculo;
- PostgreSQL y Redis;
- la red Hyperledger Besu de 4 validadores con sus contratos.

No es una pila de producción. Esa, detrás del API Gateway, está en [`infra/gateway`](../gateway/README.md).

```mermaid
flowchart LR
  subgraph supabase ["Supabase local (CLI)"]
    auth["Auth :54321<br/>usuarios de prueba"]
    storage["Storage<br/>bucket privado"]
    studio["Studio :54323"]
  end
  subgraph pila ["infra/local (Compose)"]
    api["API :3000"]
    idp["Motor IDP :8000<br/>Tesseract + forense"]
    oraculo["Oráculo :8081"]
    pg[("PostgreSQL :5433")]
    redis[("Redis")]
  end
  subgraph besu ["infra/besu (Compose)"]
    nodos["4 validadores QBFT<br/>:8545"]
    blockscout["Blockscout :3001<br/>(opcional)"]
  end
  cliente["cliente.mjs<br/>demo, validar, token"] --> api
  cliente -- "inicio de sesión" --> auth
  api -- "JWT de Supabase" --> auth
  api -- "documentos cifrados" --> storage
  api --> idp
  idp -- "visión" --> claude["API de Claude<br/>u Ollama"]
  api <--> redis
  redis <--> oraculo
  api --> pg
  oraculo --> pg
  oraculo -- "EAS y LeaseManager" --> nodos
```

La pila sigue la misma arquitectura que producción:

- la API verifica los JWT de Supabase (ADR 0004);
- guarda los documentos cifrados en un bucket privado (ADR 0018);
- el oráculo es el único que escribe en la cadena (ADR 0008).

Solo cambian dos cosas: los secretos los genera `local.sh` y el oráculo firma con una clave local (`ORACULO_FIRMANTE=local`). Para firmar con Vault, ver [`infra/vault`](../vault/README.md).

## Requisitos

| Herramienta | Versión | Para qué |
| --- | --- | --- |
| Docker con Compose v2 | Docker Desktop 4.x o Engine 27+ | Toda la pila, Supabase y Besu |
| Node | 22 | `pnpm`, la CLI de Supabase (`npx`) y `cliente.mjs` |
| pnpm | 10 | Dependencias de los contratos |
| uv | 0.11+ | Genera la red Besu (`generar_red.py`) |
| Foundry (`forge`, `cast`) | estable | Despliega los contratos y deriva direcciones |
| jq, curl, openssl | cualquiera | Scripts |

Recursos: 16 GB de RAM como mínimo (Supabase, 4 nodos Besu y la pila usan unos 8 GB) y 25 GB libres en disco.

Para la IA necesitas una de dos opciones:

- **Claude:** `ANTHROPIC_API_KEY` de la cuenta de la organización. Con documentos reales, la cuenta debe tener un acuerdo de no retención de datos (LOPDP).
- **Ollama:** el modelo `qwen2.5vl:7b`, de preferencia con una GPU NVIDIA de 8 GB o más.

### Windows: WSL2 + Docker Desktop

Los scripts son de bash y las imágenes son Linux, así que en Windows todo se ejecuta dentro de WSL2:

1. En PowerShell como administrador: `wsl --install -d Ubuntu-24.04`, reinicia y crea tu usuario de Ubuntu.
2. Instala Docker Desktop y activa *Settings → Resources → WSL integration → Ubuntu-24.04*.
3. Opcional: asigna memoria a WSL en `%UserProfile%\.wslconfig`.

   ```ini
   [wsl2]
   memory=12GB
   ```

   Después, ejecuta `wsl --shutdown`.
4. Dentro de Ubuntu, instala las herramientas:

   ```bash
   sudo apt update && sudo apt install -y git jq curl openssl build-essential
   curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash && source ~/.bashrc
   nvm install 22 && corepack enable
   curl -LsSf https://astral.sh/uv/install.sh | sh
   curl -L https://foundry.paradigm.xyz | bash && source ~/.bashrc && foundryup
   ```

5. Clona el repositorio **dentro de WSL** (`~/proyectos`), no en `C:\`. En `/mnt/c` los volúmenes de Docker son lentos y los permisos fallan.

El repositorio fuerza finales de línea LF (`.gitattributes`). Si clonaste antes en Windows con `core.autocrlf=true`, vuelve a clonar dentro de WSL.

Ollama con GPU en Windows: instala Ollama para Windows y ejecuta `ollama pull qwen2.5vl:7b`. La pila lo alcanza en `http://host.docker.internal:11434`, que es el valor por omisión de `IDP_LOCAL_URL`.

## Puesta en marcha

```bash
git clone https://github.com/zhimi99/SmartContracts-IA-BLOCKCHAIN.git && cd SmartContracts-IA-BLOCKCHAIN
pnpm install

# 1. Red Besu y contratos (infra/besu)
pnpm red:generar                       # claves, génesis y permisos en infra/besu/red/
pnpm red:iniciar                       # 4 validadores; con Blockscout: infra/besu/red.sh iniciar --explorador
pnpm red:desplegar                     # contratos → packages/contracts/deployments/1337.json

# 2. Supabase local, usuarios de prueba y .env.local
export ANTHROPIC_API_KEY=...           # opcional: sin ella el extractor queda en Ollama (local)
infra/local/local.sh preparar

# 3. API, IDP y oráculo
infra/local/local.sh iniciar           # --ollama levanta además Ollama en Docker (CPU)
infra/local/local.sh estado            # contenedores y salud
```

`preparar` hace lo siguiente:

1. Levanta Supabase local con [`supabase/config.toml`](supabase/config.toml): Auth, Storage y Studio; sin Realtime, Edge Functions ni analítica.
2. Crea los usuarios de prueba `admin@bemani.local`, `arrendador@bemani.local`, `arrendatario@bemani.local` y `auditor@bemani.local`, con su rol en `app_metadata.gobernanza_role`. Su clave queda en `LOCAL_CLAVE_USUARIOS`.
3. Inicia sesión con el administrador para leer del token real el emisor y el algoritmo que debe verificar la API.
4. Genera `infra/local/.env.local`, que no se versiona, con estos datos:
   - secretos aleatorios;
   - la cuenta del oráculo de `infra/besu/red/red.env`;
   - las direcciones de `deployments/1337.json`;
   - un firmante nuevo para el IDP;
   - la cuenta custodiada del administrador, derivada con el mismo código de la API.

`preparar --sin-supabase` cambia dos cosas: `cliente.mjs` firma los tokens y los documentos van a un volumen local. Sirve para equipos con poca memoria.

| Servicio | URL |
| --- | --- |
| API | http://127.0.0.1:3000 (`/salud`) |
| Motor IDP | http://127.0.0.1:8000 (`/docs`) |
| Oráculo | http://127.0.0.1:8081/salud |
| Supabase Studio | http://127.0.0.1:54323 (usuarios y bucket) |
| Besu RPC | http://127.0.0.1:8545 |
| Blockscout | http://localhost:3001 (con `--explorador`) |
| PostgreSQL | `postgresql://gobernanza:gobernanza@127.0.0.1:5433/gobernanza` |

## Pruebas

### Flujo de punta a punta

Usa el corpus sintético (`corpus-v1.1.zip` en la carpeta del proyecto: datos 100 % ficticios). También se puede regenerar byte a byte con `idp-ml`, en unos 3 minutos.

```bash
unzip corpus-v1.1.zip -d ~/corpus-v1.1
# o bien: (cd services/idp-ml && uv run idp-ml generar --salida ~/corpus-v1.1 --por-tipo 100)
infra/local/local.sh demo --corpus ~/corpus-v1.1
```

Con el extractor local (Ollama), `iniciar` y `demo` cargan antes el modelo en la GPU. Así la primera petición no agota `IDP_LOCAL_TIMEOUT_S` mientras varios documentos esperan en cola.

La demo recorre el flujo completo:

1. Comprueba la salud de cada servicio.
2. El arrendador crea un expediente y agrega al arrendatario.
3. Sube cuatro documentos válidos y vigentes hoy: la cédula y el certificado de propiedad del arrendador, y la cédula y el rol de pagos del arrendatario.
4. El IDP los valida con la IA y el oráculo los atesta en EAS. Si alguno queda en revisión humana, el administrador lo aprueba con su firma EIP-712. Con `--sin-aprobar-revisiones`, la demo se detiene en ese punto. Todos los documentos son VÁLIDOS en el corpus, así que un rechazo es un falso rechazo del extractor. La demo lo informa y la parte sube otro documento del mismo tipo, hasta `--reintentos` veces (2 por omisión). Al final lista los falsos rechazos.
5. Comprueba la verificación pública de un documento.
6. Genera el contrato (canon de 450 USD y depósito de 900 USD) y espera a que quede VALIDADO on-chain.
7. Firman ambas partes y el administrador activa el contrato.
8. Solo con el módulo de pagos (ADR 0030): el arrendatario informa el pago del primer período, el administrador lo aprueba y el pago queda registrado on-chain. Por defecto el módulo está apagado y la demo termina en el paso 7: la cadena queda como registro de los documentos validados y del contrato aprobado.

Para encender el módulo de pagos, despliega con `PAGOS_HABILITADOS=true pnpm red:desplegar`, pon `API_PAGOS_HABILITADOS=true` y `ORACULO_PAGOS_HABILITADOS=true` en `infra/local/.env.local` y vuelve a preparar la pila como en «La cadena se reinició».

Imprime la decisión y el score de cada documento, el UID de cada atestación y las transacciones, con enlace a Blockscout si está levantado.

### Desde el navegador, con la consola web

`preparar` deja la clave pública de Supabase en `apps/web/.env.local`. Con la pila levantada:

```bash
pnpm --filter @gobernanza/web dev    # http://localhost:5173
```

Se ingresa con `<rol>@bemani.local` y `LOCAL_CLAVE_USUARIOS`, y se recorre el mismo flujo de la demo con cada rol, con el resultado de la IA, las atestaciones y los enlaces a Blockscout. Ver [`apps/web`](../../apps/web/README.md).

### Un documento real, directo al motor IDP

```bash
node infra/local/cliente.mjs validar CEDULA ~/documentos/cedula.jpg --nombre "APELLIDOS NOMBRES" --identificacion 0102030405
```

Muestra la decisión, el score, los hallazgos y los campos extraídos. No crea expedientes ni toca la cadena.

Tipos de documento: `CEDULA`, `CONTRATO_ARRIENDO`, `ROL_DE_PAGOS`, `CERTIFICADO_PROPIEDAD` y `PLANILLA_SERVICIOS`.

Los documentos reales nunca van a git ni a la carpeta del proyecto (ADR 0005). Con `IDP_EXTRACTOR=claude`, la imagen sale a la API de Anthropic. Usa `local` (Ollama) si no hay un acuerdo de no retención.

### A mano, con curl o Postman

```bash
TOKEN=$(node infra/local/cliente.mjs token ADMIN)    # también ARRENDADOR, ARRENDATARIO y AUDITOR
curl -s http://127.0.0.1:3000/v1/auditoria -H "Authorization: Bearer $TOKEN" | jq
```

El contrato de la API está en [`openapi.yaml`](../../packages/api-contract/openapi.yaml). Todo `POST`, salvo el de tokens, exige `Idempotency-Key`.

## Configuración del motor IDP

Edita `infra/local/.env.local` y ejecuta `local.sh iniciar` otra vez.

| Variable | Valor local | Opciones |
| --- | --- | --- |
| `IDP_EXTRACTOR` | `claude` si `preparar` vio `ANTHROPIC_API_KEY`; si no, `local` | `claude`, `local`, `respaldo`, `consenso` |
| `IDP_OCR` | `tesseract` | `ninguno` (PaddleOCR no va en la imagen local) |
| `IDP_FORENSE` | `true` (política v2) | `false` (política v1) |
| `IDP_MODELOS_TEXTO` | vacío | `/modelos` con `clasificador/` y `ner/` copiados en `infra/local/modelos` (política v3, ADR 0023) |
| `IDP_LOCAL_URL` | `http://host.docker.internal:11434` | `http://ollama:11434` con `iniciar --ollama` |

## Operación

```bash
infra/local/local.sh registros api        # o idp, oraculo, migraciones
infra/local/local.sh detener              # conserva datos; Supabase también se detiene
infra/local/local.sh detener --borrar     # borra bases, documentos y Supabase
pnpm red:detener                          # borra la cadena: después, red:iniciar + red:desplegar + preparar --forzar
```

| Síntoma | Causa y solución |
| --- | --- |
| `La red Besu no está levantada` | Falta `pnpm red:iniciar`. La pila se une a la red `gobernanza-besu_besu`. |
| Documentos en `RECHAZADO` por reintentos agotados | El IDP no alcanza al extractor: revisa `local.sh registros idp`, `ANTHROPIC_API_KEY` u Ollama. |
| El oráculo rechaza las atestaciones o las decisiones | Se regeneró `.env.local` y los contenedores siguen con el anterior: `local.sh iniciar`. |
| `401` en la API | El token venció (1 h en Supabase): pide otro con `cliente.mjs token`. |
| La cadena se reinició | Ejecuta `pnpm red:desplegar`, `local.sh detener --borrar` y `local.sh preparar --forzar`. Las direcciones de los contratos cambian. |
| Puerto ocupado | Cambia `LOCAL_PUERTO_API`, `LOCAL_PUERTO_IDP`, `LOCAL_PUERTO_ORACULO` o `LOCAL_PUERTO_POSTGRES` al ejecutar `local.sh`. |

## Archivos

| Archivo | Contenido |
| --- | --- |
| [`local.sh`](local.sh) | `preparar`, `iniciar`, `estado`, `registros`, `demo` y `detener` |
| [`docker-compose.yml`](docker-compose.yml) | PostgreSQL, Redis, migraciones, API, IDP (Tesseract y ONNX), oráculo en la red de Besu, y Ollama opcional |
| [`docker-compose.supabase.yml`](docker-compose.supabase.yml) | Une la API a la red de Supabase local para usar su Storage |
| [`supabase/config.toml`](supabase/config.toml) | Supabase local: Auth, Storage con el bucket privado y Studio |
| [`cliente.mjs`](cliente.mjs) | `salud`, `token`, `validar` y `demo`; solo Node 22, sin dependencias |
