# Roles y matriz de permisos

Los roles humanos llegan como claim `gobernanza_role` en el JWT; los técnicos son cuentas de servicio. On-chain, cada rol es un rol de `AccessManager` (OpenZeppelin 5) asignado a direcciones custodiadas por el módulo.

| Rol | Quién es | Rol on-chain |
| --- | --- | --- |
| Administrador BEMANI | Gestor de la ciudad satélite, define políticas | `ADMIN_ROLE` |
| Arrendador | Propietario del inmueble | `LANDLORD_ROLE` por contrato |
| Arrendatario | Inquilino | `TENANT_ROLE` por contrato |
| Auditor | Control interno o GIHP4C, solo lectura | Ninguno (lee eventos) |
| Motor IA | Servicio IDP, firma resultados de validación | Ninguno (firma off-chain) |
| Oráculo | Único escritor en la red | `ORACLE_ROLE` |

## Matriz (C = crear, L = leer, A = aprobar, F = firmar, E = ejecutar)

| Acción | Admin | Arrendador | Arrendatario | Auditor | Motor IA | Oráculo |
| --- | --- | --- | --- | --- | --- | --- |
| Crear expediente | C | C | — | — | — | — |
| Subir documentos propios | — | C | C | — | — | — |
| Ver documentos del expediente | L | L (propios y de su contrato) | L (propios y de su contrato) | L (solo metadatos) | L | — |
| Emitir resultado de validación | — | — | — | — | C | — |
| Decidir casos en revisión humana | A | — | — | — | — | — |
| Generar contrato | C | C | — | — | — | — |
| Firmar contrato | — | F | F | — | — | — |
| Registrar atestación y contrato on-chain | — | — | — | — | — | E |
| Activar contrato (depósito recibido) | A | L | L | L | — | E |
| Revocar la atestación de un documento | A | — | — | L | — | E |
| Registrar pago | A | L | C | L | — | E |
| Registrar pago de multas | A | L | C | L | — | E |
| Aplicar penalización por mora | — | — | — | — | — | E (automática) |
| Terminar contrato y liberar depósito | A | C | C | L | — | E |
| Configurar políticas (umbrales IA, mora) | C | — | — | L | — | — |
| Consultar bitácora de auditoría | L | L (propia) | L (propia) | L | — | — |

## Reglas de gobernanza

1. Ningún contrato se registra on-chain sin atestación aprobada de todos sus documentos obligatorios.
2. El oráculo solo escribe si recibe un resultado firmado por el Motor IA (EIP-712) o una decisión firmada de un Administrador. Hay dos excepciones, ambas verificadas on-chain ([ADR 0016](../adr/0016-operaciones-del-arriendo.md)):
   - la firma del contrato, respaldada por la firma EIP-712 de la parte sobre los términos;
   - la mora, que sale del calendario fijado al crear el arriendo.
3. Toda decisión humana sobre un caso en revisión, y toda revocación, exige motivo y queda en la bitácora. On-chain y en el oráculo solo queda su hash, firmado con EIP-712 por la cuenta custodiada del administrador ([ADR 0015](../adr/0015-revision-humana-y-revocacion.md)).
4. Las políticas (umbrales, porcentaje de mora, días de gracia) son versionadas; cada contrato guarda la versión con la que nació.
