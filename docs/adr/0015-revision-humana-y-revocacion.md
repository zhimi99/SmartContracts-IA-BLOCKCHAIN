# ADR 0015: Decisiones firmadas del administrador para la revisión humana y la revocación de atestaciones

- Estado: Aceptada
- Fecha: 2026-10-23

## Contexto

La regla 2 de gobernanza ([roles y permisos](../gobernanza/roles-y-permisos.md)) dice que el oráculo solo escribe si recibe un resultado firmado por el motor IA o una decisión firmada de un administrador. Hasta la versión 0.3.0, el oráculo solo cubría la primera vía: un resultado en `REVISION_HUMANA` quedaba rechazado aunque el administrador lo aprobara. Tampoco había forma de retirar una atestación cuando aparece un fraude después de certificarse un documento, aunque el esquema `DocumentoValidado` se registró revocable (ADR 0007).

Además, la ADR 0014 dejaba definitivo cualquier rechazo. Si la API enviaba un resultado en revisión antes de la decisión, o si faltaba un firmante en la configuración, el documento quedaba bloqueado para siempre.

## Decisión

1. **Decisión del administrador con EIP-712.** El administrador aprueba un caso en revisión firmando `DecisionRevision(bytes32 docHash, bytes32 resultadoDigest, uint8 decision, bytes32 motivoHash, uint64 decididoEn)`:
   - con el dominio `{name: "GobernanzaBEMANI", version: "1", chainId}`;
   - `resultadoDigest` es el digest EIP-712 del `ResultadoValidacion` firmado por el IDP, así que la aprobación vale solo para ese resultado;
   - `motivoHash` es el keccak-256 del motivo, que queda en la bitácora de la API y nunca llega a la cadena (ADR 0005);
   - la firma la produce la cuenta custodiada del administrador en el módulo (ADR 0008).
2. **Política de la revisión.** El oráculo atesta un resultado en `REVISION_HUMANA` solo si se cumplen todas estas condiciones:
   - trae la decisión, y la firmó una dirección de `ORACULO_ADMINISTRADORES`;
   - la decisión es `APROBADO`, para ese `docHash` y ese resultado;
   - se tomó después de emitido el resultado, hace menos de 24 horas y sin fecha futura;
   - el resultado tiene menos de 30 días (`ORACULO_PLAZO_REVISION_S`).

   Un resultado `APROBADO` no admite decisión; un `RECHAZADO` nunca se atesta.
3. **Revocación con EIP-712.** El administrador firma `RevocacionAtestacion(bytes32 easUid, bytes32 docHash, bytes32 motivoHash, uint64 decididoEn)` con el mismo dominio, y la API la envía en el mensaje `oraculo.revocar-atestacion`. El oráculo revoca en EAS solo una atestación que él registró, confirmada y con ese `easUid` y ese `docHash`.
4. **Misma garantía que la atestación.** La revocación usa la transacción prefirmada y persistida antes de difundirse (ADR 0014). Los estados nuevos son:
   - CONFIRMADA → REVOCANDO → REVOCADA;
   - REVOCANDO vuelve a CONFIRMADA si la transacción revierte.

   Ambos mensajes viajan por la cola `oraculo.atestaciones`, que se consume de a uno, para respetar el orden de nonce de la cuenta.
5. **Un rechazo de política no es definitivo** (modifica el punto 1 de la ADR 0014). Una solicitud nueva para un documento RECHAZADO se evalúa otra vez. Solo la atestación confirmada o revocada es definitiva, porque solo ella dejó un efecto en la cadena.
6. **Resultados para la API.** `oraculo.resultado-atestacion` suma los estados `REVOCADO` y `REVOCACION_RECHAZADA`, el campo `revisor` en `ATESTADO`, y los motivos siguientes:
   - `REVISION_SIN_DECISION`;
   - `ADMINISTRADOR_NO_AUTORIZADO`;
   - `DECISION_INVALIDA`;
   - `DECISION_VENCIDA`;
   - `ATESTACION_NO_ENCONTRADA`.
7. **Contrato público.** Se añaden lo siguiente:
   - el endpoint `POST /v1/documentos/{documentoId}/revocacion`, para el rol Admin y con motivo obligatorio;
   - el estado de documento `REVOCADO`;
   - el webhook `documento.revocado`.

## Alternativas descartadas

- **Rol on-chain de revisor en el `AccessManager`:** el oráculo consultaría el rol en cada decisión. Exige cambiar y volver a desplegar los contratos, y el `ADMIN_ROLE` actual también permite actualizar contratos, así que no se puede repartir entre revisores. Queda como mejora junto con el esquema multi-validador de la ADR 0008.
- **Esquema EAS adicional `RevisionHumana` enlazado por `refUID`:** dejaría en la cadena quién aprobó cada caso, pero agrega otro esquema y otra transacción por documento. Por ahora el revisor queda en `oraculo.atestacion` y en la bitácora del oráculo.
- **Que la API marque el documento como aprobado y envíe un resultado `APROBADO`:** el oráculo dejaría de distinguir lo que decidió la IA de lo que decidió una persona, y la API podría aprobar sin control.

## Consecuencias

- **Doble firma verificable.** Cada atestación de un caso revisado se apoya en dos firmas: la del motor IA sobre el resultado, y la de un administrador autorizado sobre ese mismo resultado.
- **Alcance de la revocación.** Una atestación revocada deja de servir para crear arriendos nuevos (`LeaseManager` ya verifica `revocationTime`). Los arriendos activos no cambian solos: terminarlos sigue el flujo de terminación.
- **Limitación de EAS.** Solo el atestador original puede revocar. Al migrar la cuenta del oráculo a un KMS o HSM, la cuenta anterior debe quedar disponible para revocar lo que firmó, o cada atestación debe volver a emitirse con la cuenta nueva.
- **Mensajes en desorden.** La API puede recibir RECHAZADO y luego ATESTADO para el mismo documento. Aplica el último por `ocurridoEn`, y ATESTADO o REVOCADO prevalecen sobre RECHAZADO.
