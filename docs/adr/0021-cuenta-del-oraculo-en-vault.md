# ADR 0021: Cuenta del oráculo en HashiCorp Vault con un plugin de firma secp256k1

- Estado: Aceptada
- Fecha: 2026-10-30
- Concreta: la custodia en Vault de la [ADR 0008](0008-oraculo-unico-escritor.md) y el punto pendiente de la [ADR 0014](0014-oraculo-idempotente.md)

## Contexto

El oráculo es el único escritor on-chain (ADR 0008): su cuenta tiene el rol `ORACLE` en el `AccessManager` y es el atestador de todas las atestaciones EAS. Hasta la versión 0.8.0 su clave privada estaba en la variable `ORACULO_CLAVE_PRIVADA`. Quien leyera el entorno del proceso, un volcado de memoria o un `docker inspect` podía actuar como el oráculo para siempre, sin dejar rastro y sin que se pudiera limitar qué hacía con la cuenta.

Hay seis fuerzas:

- **La clave no debe salir del custodio.** El oráculo pide firmas; no recibe la clave.
- **Ethereum firma con secp256k1.** Las cuentas EOA, `msg.sender`, EAS y el `AccessManager` dependen de esa curva. **Vault Transit no la ofrece**: en Vault 2.2.1, `vault write transit/keys/x type=secp256k1` responde `unknown key type secp256k1`. Transit solo firma con P-256/384/521, Ed25519 y RSA.
- **Sin cuenta en la nube.** Christian descartó AWS KMS para la tesis: exige cuenta, tarjeta y costo por clave y por operación. La solución debe correr gratis en Docker.
- **Conservar la cuenta.** En EAS solo el atestador original revoca (ADR 0015). La migración debe poder mantener la misma dirección.
- **Privilegio mínimo y trazabilidad.** Un token del oráculo filtrado no debe servir para transferir fondos ni llamar contratos arbitrarios, y cada firma debe quedar registrada.
- **No romper lo que funciona.** El dominio y los casos de uso siguen igual (ADR 0003), y la clave local sigue disponible para desarrollo y pruebas.

## Alternativas

| Opción | secp256k1 | La clave queda fuera del oráculo | Costo y cuenta | Resultado |
| --- | --- | --- | --- | --- |
| Variable de entorno (hasta 0.8.0) | Sí | No | Ninguno | Se mantiene solo para desarrollo y pruebas |
| Vault Transit | No | Sí | Ninguno | Descartada: habría que pasar a cuentas inteligentes (ERC-4337) que verifiquen P-256 on-chain, y cambiar EAS y los roles |
| Vault KV guardando la clave | Sí | No: el oráculo la lee y la tiene en memoria | Ninguno | Descartada: solo cambia de lugar el secreto |
| Plugin de Ethereum de terceros | Sí | Sí | Ninguno | Descartada: es una API general de billetera mayor que la necesaria, de mantenimiento incierto, y habría que auditarla igual |
| **Plugin propio `firmante-eth`** | Sí | Sí | Ninguno | **Elegida** |
| KMS en la nube (AWS, Google Cloud, Azure) o HSM | Sí | Sí, con HSM validado FIPS 140 | Cuenta y pago por uso, o hardware | Trabajo futuro ([documento](../seguridad/firma-del-oraculo.md#trabajo-futuro-kms-y-hsm)) |

## Decisión

1. **Plugin de motor de secretos `firmante-eth`** (`services/firmante-vault`, Go 1.26 con el SDK de Vault):
   - genera la clave dentro de Vault, o importa una existente para conservar la cuenta;
   - la guarda en el almacenamiento del plugin, cifrado por la barrera de Vault y marcado para *seal wrap* (lo usa un sello con HSM o KMS);
   - nunca la devuelve: la lectura solo entrega la dirección, y una clave no se reemplaza ni se exporta.
2. **El plugin decide qué se firma**, con la configuración del montaje:
   - solo transacciones legacy EIP-155, del `chain_id` configurado, sin valor y sin creación de contratos;
   - solo hacia los destinos permitidos (EAS y `LeaseManager`), con topes opcionales de gas y de `gas_price`.

   Un token del oráculo filtrado sirve, como mucho, para lo que el oráculo ya hace: no transfiere fondos ni llama otros contratos. La firma usa RFC 6979 con S bajo sobre `dcrd/secp256k1`. Las pruebas comparan sus transacciones byte a byte con las de viem.
3. **Privilegio mínimo** (`infra/vault/politicas`):
   - `oraculo` solo lee la dirección de su clave y firma con ella;
   - `admin-oraculo` configura límites y crea o importa claves, pero no firma, no reemplaza y no borra;
   - borrar queda para el token raíz.

   El oráculo entra con AppRole: tokens de 1 hora (máximo 4), sin la política `default` y con el `secret_id` leído de un archivo.
4. **Adaptador en el oráculo** (`ORACULO_FIRMANTE=local|vault`):
   - la cuenta de Vault es una cuenta de viem (`toAccount`), así que `CuentaOraculo`, los ledgers y el dominio no cambian;
   - el adaptador valida antes de llamar a Vault, y después comprueba que la transacción devuelta tenga los mismos campos y la firme la cuenta esperada;
   - `ORACULO_DIRECCION` fija la cuenta esperada, `/salud` incluye Vault, y con `vault` se rechaza `ORACULO_CLAVE_PRIVADA` en el entorno;
   - el cliente renueva el token al 80 % de su vida y vuelve a iniciar sesión si Vault lo revoca.
5. **Migración y rotación.** Para migrar se importa la clave actual: la cuenta, el rol y la capacidad de revocar no cambian. Para rotar se crea una clave con otro nombre, se le concede `ORACLE` en el `AccessManager` y se conserva la anterior mientras haya atestaciones suyas que revocar.
6. **Auditoría.** Vault registra cada petición en un dispositivo de auditoría (`archivo/`), con los valores sensibles en HMAC. El CI comprueba que las firmas del oráculo quedan en la bitácora.
7. **Vault en Docker** (`infra/vault`):
   - la imagen `hashicorp/vault:2.2.1` lleva el plugin compilado, y Vault solo lo ejecuta si coincide su SHA-256;
   - `vault.sh` inicializa, abre y configura Vault, y crea o importa la clave;
   - en desarrollo, Vault se publica solo en `127.0.0.1`, con un fragmento de apertura y sin TLS. Lo que cambia en producción está en el [documento de seguridad](../seguridad/firma-del-oraculo.md#de-desarrollo-a-produccion).

## Consecuencias

- **La clave sale del oráculo.** Un atacante con el entorno o la memoria del oráculo obtiene, como mucho, un token de una hora limitado a las llamadas que el oráculo ya hace, y cada uso queda en la auditoría de Vault.
- **Latencia.** Medida con 500 firmas de una transacción de 404 bytes de calldata, en el mismo host y sin TLS: p50 de 5,5 ms y p95 de 6,6 ms con Vault, frente a 0,44 ms y 0,68 ms con la clave local. Es despreciable frente al tiempo de bloque y a la espera de confirmación.
- **Vault es una dependencia para escribir on-chain.** Si Vault está sellado o caído, la firma falla, BullMQ reintenta el trabajo y `/salud` responde 503. En producción se necesita Vault con alta disponibilidad (Raft) y auto-unseal.
- **El plugin es código propio que firma.** Se acota con una curva de una librería probada (`dcrd/secp256k1`), sin criptografía propia salvo el RLP. Lo cubren vectores contra viem, pruebas del backend y pruebas contra un Vault real en CI, y OSV-Scanner revisa sus dependencias.
- **Licencia.** Vault se distribuye con la Business Source License desde la versión 1.14. El uso interno está permitido. OpenBao, el fork con licencia MPL, expone la misma API de plugins y es la alternativa si la licencia importa.
- **Sin firmas de mensajes.** La cuenta de Vault no firma mensajes ni datos EIP-712: el oráculo no los necesita, y las cuentas custodiadas de las partes siguen en la API (ADR 0018).
