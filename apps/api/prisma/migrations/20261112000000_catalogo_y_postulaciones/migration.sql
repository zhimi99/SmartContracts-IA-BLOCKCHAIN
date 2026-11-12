-- v0.17.0: catálogo de inmuebles y postulaciones (ADR 0028). Solo agrega tablas y tipos.
-- CreateEnum
CREATE TYPE "gobernanza"."TipoInmueble" AS ENUM ('DEPARTAMENTO', 'CASA', 'SUITE');

-- CreateEnum
CREATE TYPE "gobernanza"."CalidadArrendador" AS ENUM ('PROPIETARIO', 'INMOBILIARIA', 'ENCARGADO');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoInmueble" AS ENUM ('PUBLICADO', 'PAUSADO', 'RESERVADO');

-- CreateEnum
CREATE TYPE "gobernanza"."EstadoPostulacion" AS ENUM ('ENVIADA', 'ACEPTADA', 'RECHAZADA', 'RETIRADA');

-- CreateTable
CREATE TABLE "gobernanza"."inmueble" (
    "id" UUID NOT NULL,
    "arrendador_id" TEXT NOT NULL,
    "calidad" "gobernanza"."CalidadArrendador" NOT NULL,
    "anunciante" TEXT,
    "titulo" TEXT NOT NULL,
    "descripcion" TEXT NOT NULL,
    "tipo" "gobernanza"."TipoInmueble" NOT NULL,
    "sector" TEXT NOT NULL,
    "ciudad" TEXT NOT NULL,
    "canon" BIGINT NOT NULL,
    "deposito" BIGINT NOT NULL,
    "habitaciones" INTEGER NOT NULL,
    "banos" INTEGER NOT NULL,
    "area_m2" INTEGER NOT NULL,
    "capacidad" INTEGER NOT NULL,
    "amoblado" BOOLEAN NOT NULL,
    "admite_mascotas" BOOLEAN NOT NULL,
    "disponible_desde" DATE NOT NULL,
    "estado" "gobernanza"."EstadoInmueble" NOT NULL,
    "creado_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizado_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "inmueble_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gobernanza"."postulacion" (
    "id" UUID NOT NULL,
    "inmueble_id" UUID NOT NULL,
    "expediente_id" UUID NOT NULL,
    "postulante_id" TEXT NOT NULL,
    "estado" "gobernanza"."EstadoPostulacion" NOT NULL,
    "ocupantes" INTEGER NOT NULL,
    "mascotas" BOOLEAN NOT NULL,
    "fecha_ingreso" DATE NOT NULL,
    "datos_cifrados" BYTEA NOT NULL,
    "motivo_decision" TEXT,
    "decidida_en" TIMESTAMPTZ(3),
    "creada_en" TIMESTAMPTZ(3) NOT NULL,
    "actualizada_en" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "postulacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inmueble_arrendador_id_idx" ON "gobernanza"."inmueble"("arrendador_id");

-- CreateIndex
CREATE INDEX "inmueble_estado_creado_en_id_idx" ON "gobernanza"."inmueble"("estado", "creado_en" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "postulacion_expediente_id_key" ON "gobernanza"."postulacion"("expediente_id");

-- CreateIndex
CREATE INDEX "postulacion_inmueble_id_creada_en_idx" ON "gobernanza"."postulacion"("inmueble_id", "creada_en");

-- CreateIndex
CREATE INDEX "postulacion_postulante_id_creada_en_idx" ON "gobernanza"."postulacion"("postulante_id", "creada_en");

-- AddForeignKey
ALTER TABLE "gobernanza"."postulacion" ADD CONSTRAINT "postulacion_inmueble_id_fkey" FOREIGN KEY ("inmueble_id") REFERENCES "gobernanza"."inmueble"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gobernanza"."postulacion" ADD CONSTRAINT "postulacion_expediente_id_fkey" FOREIGN KEY ("expediente_id") REFERENCES "gobernanza"."expediente"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Una sola postulación viva (ENVIADA o ACEPTADA) por postulante e inmueble.
CREATE UNIQUE INDEX "postulacion_viva_por_postulante" ON "gobernanza"."postulacion"("inmueble_id", "postulante_id") WHERE "estado" IN ('ENVIADA', 'ACEPTADA');

-- Restricciones del contrato, también en la base.
ALTER TABLE "gobernanza"."inmueble" ADD CONSTRAINT "inmueble_canon_positivo" CHECK ("canon" > 0 AND "deposito" >= 0);
