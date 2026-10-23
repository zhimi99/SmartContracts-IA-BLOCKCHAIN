-- v0.7.0: contratos y pagos (ADR 0016 y 0019). Solo agrega tablas y tipos: no toca las de la versión 0.6.0.

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoContrato" AS ENUM ('BORRADOR', 'VALIDADO', 'FIRMADO', 'ACTIVO', 'EN_MORA', 'TERMINADO');

-- CreateEnum
CREATE TYPE "gobernanza"."TipoOperacion" AS ENUM ('CREAR', 'FIRMAR', 'ACTIVAR', 'REGISTRAR_PAGO', 'MARCAR_MORA', 'LIQUIDAR_DEUDA', 'TERMINAR');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoOperacion" AS ENUM ('PENDIENTE_APROBACION', 'ENVIADA', 'EJECUTADA', 'RECHAZADA');

-- CreateTable
CREATE TABLE "gobernanza"."contrato" (
    "id" UUID NOT NULL,
    "expediente_id" UUID NOT NULL,
    "estado" "gobernanza"."EstadoContrato" NOT NULL,
    "canon" BIGINT NOT NULL,
    "deposito" BIGINT NOT NULL,
    "inicio" DATE NOT NULL,
    "fin" DATE NOT NULL,
    "dia_de_pago" INTEGER NOT NULL,
    "calendario" JSONB NOT NULL,
    "politica_version" INTEGER NOT NULL,
    "dias_gracia" INTEGER NOT NULL,
    "multa_bps" INTEGER NOT NULL,
    "arrendador" CHAR(42) NOT NULL,
    "arrendatario" CHAR(42) NOT NULL,
    "atestaciones" TEXT[],
    "creado_por" TEXT NOT NULL,
    "motivo_rechazo" TEXT,
    "lease_id" TEXT,
    "registro_tx" CHAR(66),
    "registrado_en" TIMESTAMPTZ(3),
    "periodos_pagados" INTEGER NOT NULL DEFAULT 0,
    "deuda" BIGINT NOT NULL DEFAULT 0,
    "bloque_estado" BIGINT,
    "firmas" JSONB NOT NULL DEFAULT '[]',
    "creado_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contrato_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."operacion_contrato" (
    "id" UUID NOT NULL,
    "contrato_id" UUID NOT NULL,
    "tipo" "gobernanza"."TipoOperacion" NOT NULL,
    "estado" "gobernanza"."EstadoOperacion" NOT NULL,
    "clave" TEXT,
    "parametros" JSONB NOT NULL,
    "solicitada_por" TEXT NOT NULL,
    "decision_admin_id" TEXT,
    "decision" "gobernanza"."DecisionHumana",
    "decision_motivo" TEXT,
    "motivo_hash" CHAR(66),
    "decidido_en" TIMESTAMPTZ(3),
    "parametros_hash" CHAR(66),
    "firma" CHAR(132),
    "firmante" CHAR(42),
    "tx_hash" CHAR(66),
    "bloque" BIGINT,
    "efecto" JSONB,
    "autorizador" CHAR(42),
    "motivo_rechazo" TEXT,
    "creada_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "operacion_contrato_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contrato_expediente_id_key" ON "gobernanza"."contrato"("expediente_id");

-- CreateIndex
CREATE UNIQUE INDEX "contrato_lease_id_key" ON "gobernanza"."contrato"("lease_id");

-- CreateIndex
CREATE INDEX "contrato_estado_idx" ON "gobernanza"."contrato"("estado");

-- CreateIndex
CREATE INDEX "operacion_contrato_contrato_id_creada_en_idx" ON "gobernanza"."operacion_contrato"("contrato_id", "creada_en");

-- AddForeignKey
ALTER TABLE "gobernanza"."contrato" ADD CONSTRAINT "contrato_expediente_id_fkey" FOREIGN KEY ("expediente_id") REFERENCES "gobernanza"."expediente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."operacion_contrato" ADD CONSTRAINT "operacion_contrato_contrato_id_fkey" FOREIGN KEY ("contrato_id") REFERENCES "gobernanza"."contrato"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Índice parcial que Prisma no expresa en el esquema (ADR 0019): una sola operación vigente por contrato,
-- tipo y clave. La clave es '' para CREAR, ACTIVAR y TERMINAR, el rol para FIRMAR y el período para
-- REGISTRAR_PAGO y MARCAR_MORA; LIQUIDAR_DEUDA no lleva clave. Un rechazo libera la clave.
CREATE UNIQUE INDEX "operacion_vigente" ON "gobernanza"."operacion_contrato"("contrato_id", "tipo", "clave")
  WHERE "clave" IS NOT NULL AND "estado" <> 'RECHAZADA';
