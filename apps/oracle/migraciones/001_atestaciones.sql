-- Estado del oráculo en su propio esquema de PostgreSQL (ADR 0014). La API usa el esquema "gobernanza".
-- Sin datos personales: hashes, direcciones seudónimas y datos de transacciones (ADR 0005).

CREATE TABLE oraculo.atestacion (
  documento_id         uuid PRIMARY KEY,
  doc_hash             text NOT NULL CHECK (doc_hash ~ '^0x[0-9a-f]{64}$'),
  receptor             text NOT NULL CHECK (receptor ~ '^0x[0-9a-fA-F]{40}$'),
  estado               text NOT NULL CHECK (estado IN ('PENDIENTE', 'CONFIRMADA', 'RECHAZADA')),
  tx_hash              text CHECK (tx_hash ~ '^0x[0-9a-f]{64}$'),
  transaccion_firmada  text,
  eas_uid              text CHECK (eas_uid ~ '^0x[0-9a-f]{64}$'),
  bloque               bigint,
  motivo               text,
  detalle              text,
  creada_en            timestamptz NOT NULL,
  actualizada_en       timestamptz NOT NULL,
  CONSTRAINT atestacion_pendiente CHECK (estado <> 'PENDIENTE' OR (tx_hash IS NOT NULL AND transaccion_firmada IS NOT NULL)),
  CONSTRAINT atestacion_confirmada CHECK (estado <> 'CONFIRMADA' OR (eas_uid IS NOT NULL AND bloque IS NOT NULL)),
  CONSTRAINT atestacion_rechazada CHECK (estado <> 'RECHAZADA' OR motivo IS NOT NULL)
);

CREATE INDEX atestacion_pendientes ON oraculo.atestacion (actualizada_en) WHERE estado = 'PENDIENTE';

-- Bitácora de auditoría: una fila por cada cambio de estado, nunca se actualiza ni se borra.
CREATE TABLE oraculo.bitacora (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  documento_id   uuid NOT NULL,
  estado         text NOT NULL,
  tx_hash        text,
  eas_uid        text,
  motivo         text,
  registrado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX bitacora_documento ON oraculo.bitacora (documento_id, id);
