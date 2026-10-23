# ADR 0018: Cuentas custodiadas, cifrado de documentos y huella con sal

- Estado: Aceptada
- Fecha: 2026-10-23

## Contexto

Tres decisiones anteriores dejaron abierta su implementación en la API:

- **Cuentas custodiadas (ADR 0008 y 0015).** Las partes y los administradores no manejan billeteras. Aun así, la atestación necesita la dirección de la parte (`receptor`) y el oráculo exige decisiones EIP-712 firmadas por la cuenta de un administrador autorizado.
- **Cifrado (ADR 0005).** Los documentos y los datos extraídos se guardan cifrados con AES-256-GCM y claves por expediente.
- **Hash con sal (ADR 0005).** On-chain solo van hashes con sal. Hasta la versión 0.5.0, el IDP firmaba el SHA-256 del archivo sin sal, y ese valor llegaba a EAS. Quien tuviera una copia del documento podía comprobar si fue atestado.

## Decisión

1. **Cuentas custodiadas derivadas con HKDF.**
   - La clave secp256k1 de cada usuario se deriva con HKDF-SHA256:
     - material de entrada: `API_SEMILLA_CUSTODIA`, 32 bytes;
     - sal: `gobernanza/custodia/v1`;
     - info: el id de Supabase del usuario.
   - Si el resultado cae fuera del rango válido de la curva, se deriva otra vez con un contador.
   - No hay tabla de claves. La dirección se calcula cuando hace falta y se guarda en la parte como referencia.
   - La API firma con esas cuentas `DecisionRevision` y `RevocacionAtestacion`. En la versión 0.7.0 firmará también `LeaseSignature` y `DecisionArriendo`.
   - La dirección de cada administrador se obtiene con `pnpm --filter @gobernanza/api cuenta:direccion <id>` y se agrega a `ORACULO_ADMINISTRADORES`.
   - Todo queda detrás del puerto `Custodia`, de modo que pasar a un KMS con una clave por usuario solo cambia el adaptador.
2. **Doble factor para las decisiones del administrador.** Con `API_EXIGIR_MFA_ADMIN=true`, la API firma una decisión solo si el JWT trae `aal2`, es decir, si el administrador inició sesión con un segundo factor en Supabase.
3. **Cifrado por sobre.**
   - Cada expediente tiene una clave de datos AES-256 aleatoria. Se guarda envuelta con la clave maestra `API_CLAVE_MAESTRA` (AES-256-GCM).
   - El archivo y los campos extraídos se cifran con AES-256-GCM. Como dato asociado se usa el id del documento, así que un cifrado no se puede mover a otro documento.
   - Borrar la clave envuelta de un expediente hace ilegibles todos sus datos (*crypto-shredding*).
   - El puerto `ProveedorClaves` permite usar Vault Transit como clave maestra. Vault Transit sí cifra con AES-GCM; lo que no hace es firmar con secp256k1.
4. **Huella con sal.**
   - La huella on-chain de un documento es `docHash = SHA-256(sal ‖ SHA-256(archivo))`, con una sal aleatoria de 32 bytes por documento.
   - La API genera la sal, la envía al IDP en el campo `sal` y la guarda off-chain.
   - El IDP firma esa huella, el oráculo la atesta y el QR del contrato la lleva para la verificación pública.
   - El SHA-256 del archivo queda solo off-chain, para verificar la integridad del almacenamiento.

## Alternativas descartadas

- **Billetera HD (BIP-32) con un índice por usuario en la base:** necesita una tabla de índices que se debe respaldar, y no aporta nada sobre HKDF, porque las claves tampoco se exportan.
- **Clave privada aleatoria por usuario, cifrada en la base:** es equivalente en seguridad, pero agrega un dato crítico más para respaldar y migrar.
- **Firma de las decisiones en el navegador del administrador con su propia billetera:** contradice la ADR 0008 (sin billeteras para usuarios) y obliga a cada administrador a gestionar claves.
- **Sal derivada del id del documento:** cualquiera que conozca el id podría recalcular la huella. La sal aleatoria solo existe off-chain.

## Consecuencias

- **Derecho de supresión.** Borrar la sal, el archivo y la clave del expediente deja la huella on-chain sin relación posible con la persona.
- **Riesgo concentrado.** Quien obtenga `API_SEMILLA_CUSTODIA` puede firmar como cualquier usuario, y quien obtenga `API_CLAVE_MAESTRA` puede leer los documentos. En producción, ambas se inyectan desde Vault o un KMS y nunca se escriben en disco. El incremento de KMS/HSM del OE4 lleva la custodia a un KMS.
- **Compatibilidad.** El IDP sigue aceptando peticiones sin `sal`, para pruebas, y entonces firma el SHA-256 del archivo. La API siempre la envía.
- **Verificación pública.** `GET /v1/verificar/{hash}` recibe la huella con sal. Para probar que un archivo corresponde a una huella hacen falta el archivo y su sal.
