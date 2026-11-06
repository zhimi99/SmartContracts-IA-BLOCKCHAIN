-- Bandeja de expedientes (GET /v1/expedientes): del más reciente al más antiguo.
CREATE INDEX "expediente_creado_en_id_idx" ON "gobernanza"."expediente"("creado_en" DESC, "id" DESC);
