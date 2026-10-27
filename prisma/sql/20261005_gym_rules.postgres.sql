-- PostgreSQL migration for a database already using auth/control_escolar/public.
-- Review the target database before applying. The current Prisma migration
-- chain is MySQL, so this must not be run through `prisma migrate deploy`.
-- Previously inactive accounts are intentionally left unchanged: the old
-- data does not distinguish an administrative suspension from a period close.
ALTER TABLE "control_escolar"."Periodo"
  ADD COLUMN "fecha_cierre" TIMESTAMP(3);

-- Fix the scoring cutoff for periods that were already inactive before this
-- migration. Their precise deactivation timestamp is not available.
UPDATE "control_escolar"."Periodo"
  SET "fecha_cierre" = CURRENT_TIMESTAMP
  WHERE "estado" = 'inactivo' AND "fecha_cierre" IS NULL;

CREATE TABLE "auth"."notificacion" (
  "id_notificacion" SERIAL NOT NULL,
  "id_usuario" INTEGER NOT NULL,
  "tipo" TEXT NOT NULL,
  "titulo" TEXT NOT NULL,
  "mensaje" TEXT NOT NULL,
  "fecha_creacion" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "fecha_lectura" TIMESTAMP(3),
  CONSTRAINT "notificacion_pkey" PRIMARY KEY ("id_notificacion")
);

CREATE INDEX "notificacion_id_usuario_fecha_creacion_idx"
  ON "auth"."notificacion"("id_usuario", "fecha_creacion");

ALTER TABLE "auth"."notificacion"
  ADD CONSTRAINT "notificacion_id_usuario_fkey"
  FOREIGN KEY ("id_usuario") REFERENCES "auth"."Usuario"("id_usuario")
  ON DELETE CASCADE ON UPDATE CASCADE;
