-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "gobernanza";

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoExpediente" AS ENUM ('ABIERTO', 'EN_VALIDACION', 'APROBADO', 'RECHAZADO', 'CONTRATADO', 'CERRADO');

-- CreateEnum
CREATE TYPE "gobernanza"."RolParte" AS ENUM ('ARRENDADOR', 'ARRENDATARIO', 'GARANTE');

-- CreateEnum
CREATE TYPE "gobernanza"."TipoDocumento" AS ENUM ('CEDULA', 'CONTRATO_ARRIENDO', 'ROL_DE_PAGOS', 'CERTIFICADO_PROPIEDAD', 'PLANILLA_SERVICIOS');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoDocumento" AS ENUM ('RECIBIDO', 'PROCESANDO', 'APROBADO', 'REVISION_HUMANA', 'RECHAZADO', 'ATESTADO', 'REVOCADO');

-- CreateEnum
CREATE TYPE "gobernanza"."DecisionIa" AS ENUM ('APROBADO', 'REVISION_HUMANA', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "gobernanza"."DecisionHumana" AS ENUM ('APROBADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoRevocacion" AS ENUM ('SOLICITADA', 'CONFIRMADA', 'RECHAZADA');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoIdempotencia" AS ENUM ('EN_CURSO', 'COMPLETADA');

-- CreateTable
CREATE TABLE "gobernanza"."expediente" (
    "id" UUID NOT NULL,
    "external_property_id" TEXT NOT NULL,
    "estado" "gobernanza"."EstadoExpediente" NOT NULL,
    "politica_version" INTEGER NOT NULL,
    "creado_por" TEXT NOT NULL,
    "clave_envuelta" BYTEA NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expediente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."parte" (
    "id" UUID NOT NULL,
    "expediente_id" UUID NOT NULL,
    "external_user_id" TEXT NOT NULL,
    "rol" "gobernanza"."RolParte" NOT NULL,
    "direccion" CHAR(42) NOT NULL,
    "datos_declarados_cifrados" BYTEA,
    "creado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "parte_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."documento" (
    "id" UUID NOT NULL,
    "expediente_id" UUID NOT NULL,
    "parte_id" UUID NOT NULL,
    "tipo" "gobernanza"."TipoDocumento" NOT NULL,
    "estado" "gobernanza"."EstadoDocumento" NOT NULL,
    "sha256" CHAR(66) NOT NULL,
    "sal" CHAR(66) NOT NULL,
    "huella" CHAR(66) NOT NULL,
    "mime" TEXT NOT NULL,
    "tamano" INTEGER NOT NULL,
    "clave_almacen" TEXT NOT NULL,
    "motivo_rechazo" TEXT,
    "oraculo_ocurrido_en" TIMESTAMPTZ(3),
    "creado_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."validacion" (
    "id" UUID NOT NULL,
    "documento_id" UUID NOT NULL,
    "decision" "gobernanza"."DecisionIa" NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "hallazgos" JSONB NOT NULL,
    "campos_cifrados" BYTEA NOT NULL,
    "model_version" TEXT NOT NULL,
    "emitido_en" TIMESTAMPTZ(3) NOT NULL,
    "firma" CHAR(132) NOT NULL,
    "firmante" CHAR(42) NOT NULL,
    "mensaje_firmado" JSONB NOT NULL,
    "creada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "validacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."revision_humana" (
    "validacion_id" UUID NOT NULL,
    "admin_id" TEXT NOT NULL,
    "decision" "gobernanza"."DecisionHumana" NOT NULL,
    "motivo" TEXT NOT NULL,
    "motivo_hash" CHAR(66) NOT NULL,
    "decidido_en" TIMESTAMPTZ(3) NOT NULL,
    "firma" CHAR(132),
    "firmante" CHAR(42),

    CONSTRAINT "revision_humana_pkey" PRIMARY KEY ("validacion_id")
);

-- CreateTable
CREATE TABLE "gobernanza"."atestacion" (
    "documento_id" UUID NOT NULL,
    "eas_uid" CHAR(66) NOT NULL,
    "tx_hash" CHAR(66) NOT NULL,
    "bloque" BIGINT NOT NULL,
    "receptor" CHAR(42) NOT NULL,
    "revisor" CHAR(42),
    "atestada_en" TIMESTAMPTZ(3) NOT NULL,
    "revocador" CHAR(42),
    "revocacion_tx" CHAR(66),
    "revocacion_bloque" BIGINT,
    "revocada_en" TIMESTAMPTZ(3),

    CONSTRAINT "atestacion_pkey" PRIMARY KEY ("documento_id")
);

-- CreateTable
CREATE TABLE "gobernanza"."revocacion" (
    "id" UUID NOT NULL,
    "documento_id" UUID NOT NULL,
    "estado" "gobernanza"."EstadoRevocacion" NOT NULL,
    "motivo" TEXT NOT NULL,
    "motivo_hash" CHAR(66) NOT NULL,
    "solicitada_por" TEXT NOT NULL,
    "decidido_en" TIMESTAMPTZ(3) NOT NULL,
    "firma" CHAR(132) NOT NULL,
    "firmante" CHAR(42) NOT NULL,
    "rechazo_motivo" TEXT,
    "rechazo_detalle" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "revocacion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."evento_auditoria" (
    "id" UUID NOT NULL,
    "secuencia" BIGSERIAL NOT NULL,
    "actor" TEXT NOT NULL,
    "accion" TEXT NOT NULL,
    "entidad" TEXT NOT NULL,
    "detalle" JSONB NOT NULL,
    "payload_hash" CHAR(66) NOT NULL,
    "hash" CHAR(66) NOT NULL,
    "prev_hash" CHAR(66),
    "ocurrido_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "evento_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."suscripcion_webhook" (
    "id" UUID NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "eventos" TEXT[],
    "secreto_cifrado" BYTEA NOT NULL,
    "activa" BOOLEAN NOT NULL,
    "creada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "suscripcion_webhook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."outbox_evento" (
    "id" UUID NOT NULL,
    "destino" TEXT NOT NULL,
    "trabajo" TEXT NOT NULL,
    "datos" JSONB NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL,
    "publicado_en" TIMESTAMPTZ(3),
    "intentos" INTEGER NOT NULL DEFAULT 0,
    "ultimo_error" TEXT,

    CONSTRAINT "outbox_evento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."idempotencia" (
    "principal" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "metodo" TEXT NOT NULL,
    "ruta" TEXT NOT NULL,
    "huella" CHAR(66) NOT NULL,
    "estado" "gobernanza"."EstadoIdempotencia" NOT NULL,
    "codigo" INTEGER,
    "respuesta" JSONB,
    "creada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "idempotencia_pkey" PRIMARY KEY ("principal","clave")
);

-- CreateIndex
CREATE INDEX "expediente_external_property_id_idx" ON "gobernanza"."expediente"("external_property_id");

-- CreateIndex
CREATE INDEX "parte_external_user_id_idx" ON "gobernanza"."parte"("external_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "parte_expediente_id_external_user_id_key" ON "gobernanza"."parte"("expediente_id", "external_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "documento_huella_key" ON "gobernanza"."documento"("huella");

-- CreateIndex
CREATE INDEX "documento_parte_id_tipo_idx" ON "gobernanza"."documento"("parte_id", "tipo");

-- CreateIndex
CREATE INDEX "documento_expediente_id_idx" ON "gobernanza"."documento"("expediente_id");

-- CreateIndex
CREATE INDEX "validacion_documento_id_creada_en_idx" ON "gobernanza"."validacion"("documento_id", "creada_en");

-- CreateIndex
CREATE UNIQUE INDEX "atestacion_eas_uid_key" ON "gobernanza"."atestacion"("eas_uid");

-- CreateIndex
CREATE INDEX "revocacion_documento_id_idx" ON "gobernanza"."revocacion"("documento_id");

-- CreateIndex
CREATE UNIQUE INDEX "evento_auditoria_secuencia_key" ON "gobernanza"."evento_auditoria"("secuencia");

-- CreateIndex
CREATE INDEX "evento_auditoria_entidad_idx" ON "gobernanza"."evento_auditoria"("entidad");

-- CreateIndex
CREATE INDEX "evento_auditoria_actor_idx" ON "gobernanza"."evento_auditoria"("actor");

-- AddForeignKey
ALTER TABLE "gobernanza"."parte" ADD CONSTRAINT "parte_expediente_id_fkey" FOREIGN KEY ("expediente_id") REFERENCES "gobernanza"."expediente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."documento" ADD CONSTRAINT "documento_expediente_id_fkey" FOREIGN KEY ("expediente_id") REFERENCES "gobernanza"."expediente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."documento" ADD CONSTRAINT "documento_parte_id_fkey" FOREIGN KEY ("parte_id") REFERENCES "gobernanza"."parte"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."validacion" ADD CONSTRAINT "validacion_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "gobernanza"."documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."revision_humana" ADD CONSTRAINT "revision_humana_validacion_id_fkey" FOREIGN KEY ("validacion_id") REFERENCES "gobernanza"."validacion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."atestacion" ADD CONSTRAINT "atestacion_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "gobernanza"."documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."revocacion" ADD CONSTRAINT "revocacion_documento_id_fkey" FOREIGN KEY ("documento_id") REFERENCES "gobernanza"."documento"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Índices parciales que Prisma no expresa en el esquema (ADR 0017).
-- A lo sumo una revocación en curso por documento.
CREATE UNIQUE INDEX "revocacion_en_curso" ON "gobernanza"."revocacion"("documento_id") WHERE "estado" = 'SOLICITADA';

-- A lo sumo un documento vigente por parte y tipo: los rechazados y revocados no cuentan.
CREATE UNIQUE INDEX "documento_vigente" ON "gobernanza"."documento"("parte_id", "tipo")
  WHERE "estado" NOT IN ('RECHAZADO', 'REVOCADO');

-- El despachador solo recorre lo pendiente.
CREATE INDEX "outbox_pendiente" ON "gobernanza"."outbox_evento"("creado_en") WHERE "publicado_en" IS NULL;
