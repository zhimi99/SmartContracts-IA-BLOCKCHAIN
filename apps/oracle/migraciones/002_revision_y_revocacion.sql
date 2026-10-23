-- Revisión humana y revocación de atestaciones (ADR 0015). Solo direcciones y hashes: el motivo en texto
-- queda en la bitácora de la API (ADR 0005).

ALTER TABLE oraculo.atestacion
  ADD COLUMN revisor                 text CHECK (revisor ~ '^0x[0-9a-fA-F]{40}$'),
  ADD COLUMN revision_motivo_hash    text CHECK (revision_motivo_hash ~ '^0x[0-9a-f]{64}$'),
  ADD COLUMN revocador               text CHECK (revocador ~ '^0x[0-9a-fA-F]{40}$'),
  ADD COLUMN revocacion_motivo_hash  text CHECK (revocacion_motivo_hash ~ '^0x[0-9a-f]{64}$'),
  ADD COLUMN revocacion_tx_hash      text CHECK (revocacion_tx_hash ~ '^0x[0-9a-f]{64}$'),
  ADD COLUMN revocacion_firmada      text,
  ADD COLUMN revocacion_bloque       bigint;

ALTER TABLE oraculo.atestacion
  DROP CONSTRAINT atestacion_estado_check,
  ADD CONSTRAINT atestacion_estado_check
    CHECK (estado IN ('PENDIENTE', 'CONFIRMADA', 'RECHAZADA', 'REVOCANDO', 'REVOCADA')),
  DROP CONSTRAINT atestacion_confirmada,
  ADD CONSTRAINT atestacion_confirmada
    CHECK (estado NOT IN ('CONFIRMADA', 'REVOCANDO', 'REVOCADA') OR (eas_uid IS NOT NULL AND bloque IS NOT NULL)),
  ADD CONSTRAINT atestacion_revision CHECK ((revisor IS NULL) = (revision_motivo_hash IS NULL)),
  ADD CONSTRAINT atestacion_revocando CHECK (estado <> 'REVOCANDO' OR (
    revocador IS NOT NULL AND revocacion_motivo_hash IS NOT NULL
    AND revocacion_tx_hash IS NOT NULL AND revocacion_firmada IS NOT NULL)),
  ADD CONSTRAINT atestacion_revocada CHECK (estado <> 'REVOCADA' OR (
    revocador IS NOT NULL AND revocacion_motivo_hash IS NOT NULL
    AND revocacion_tx_hash IS NOT NULL AND revocacion_bloque IS NOT NULL));

-- Quién decidió el cambio: el revisor al registrar un caso revisado, el revocador al revocar.
ALTER TABLE oraculo.bitacora ADD COLUMN actor text;
