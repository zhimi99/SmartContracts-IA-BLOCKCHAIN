-- Operaciones del arriendo en el LeaseManager (ADR 0016). Solo direcciones seudónimas, montos, fechas y hashes:
-- el motivo de cada decisión en texto queda en la bitácora de la API (ADR 0005).

CREATE TABLE oraculo.operacion (
  operacion_id          uuid PRIMARY KEY,
  contrato_id           uuid NOT NULL,
  operacion             text NOT NULL CHECK (operacion IN (
    'CREAR', 'FIRMAR', 'ACTIVAR', 'REGISTRAR_PAGO', 'MARCAR_MORA', 'LIQUIDAR_DEUDA', 'TERMINAR')),
  instruccion           jsonb NOT NULL,
  lease_id              numeric(78, 0) CHECK (lease_id > 0),
  vence_en              bigint,
  estado                text NOT NULL CHECK (estado IN ('PENDIENTE', 'CONFIRMADA', 'RECHAZADA')),
  autorizador           text CHECK (autorizador ~ '^0x[0-9a-fA-F]{40}$'),
  decision_motivo_hash  text CHECK (decision_motivo_hash ~ '^0x[0-9a-f]{64}$'),
  tx_hash               text CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  transaccion_firmada   text,
  bloque                bigint,
  efecto                jsonb,
  arriendo              jsonb,
  motivo                text,
  detalle               text,
  creada_en             timestamptz NOT NULL,
  actualizada_en        timestamptz NOT NULL,
  CONSTRAINT operacion_instruccion CHECK (instruccion->>'operacion' = operacion),
  CONSTRAINT operacion_pendiente CHECK (estado <> 'PENDIENTE' OR (tx_hash IS NOT NULL AND transaccion_firmada IS NOT NULL)),
  CONSTRAINT operacion_confirmada CHECK (estado <> 'CONFIRMADA' OR (
    lease_id IS NOT NULL AND tx_hash IS NOT NULL AND bloque IS NOT NULL AND efecto IS NOT NULL AND arriendo IS NOT NULL)),
  CONSTRAINT operacion_rechazada CHECK (estado <> 'RECHAZADA' OR motivo IS NOT NULL),
  CONSTRAINT operacion_lease CHECK (operacion = 'CREAR' OR estado = 'RECHAZADA' OR lease_id IS NOT NULL),
  CONSTRAINT operacion_autorizacion CHECK ((autorizador IS NULL) = (decision_motivo_hash IS NULL))
);

-- A lo sumo una transacción en vuelo por contrato: la siguiente operación espera a que se confirme.
CREATE UNIQUE INDEX operacion_en_vuelo ON oraculo.operacion (contrato_id) WHERE estado = 'PENDIENTE';
-- Un solo arriendo por contrato.
CREATE UNIQUE INDEX operacion_un_arriendo ON oraculo.operacion (contrato_id)
  WHERE operacion = 'CREAR' AND estado <> 'RECHAZADA';
CREATE INDEX operacion_contrato ON oraculo.operacion (contrato_id, creada_en);

-- Bitácora de auditoría de las operaciones: una fila por cada cambio de estado, nunca se actualiza ni se borra.
CREATE TABLE oraculo.bitacora_operacion (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  operacion_id   uuid NOT NULL,
  contrato_id    uuid NOT NULL,
  operacion      text NOT NULL,
  estado         text NOT NULL,
  lease_id       numeric(78, 0),
  tx_hash        text,
  motivo         text,
  -- Administrador que autorizó la operación, si la exige.
  actor          text,
  registrado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bitacora_operacion_contrato ON oraculo.bitacora_operacion (contrato_id, id);
