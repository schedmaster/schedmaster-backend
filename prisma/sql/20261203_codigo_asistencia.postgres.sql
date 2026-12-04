-- ==========================================================
-- SCHEDMASTER — Códigos de asistencia (ESP32)
-- Se puede correr más de una vez sin errores (todo usa IF NOT EXISTS).
-- Ejecutar contra la base de datos de Render (PostgreSQL) que ya usa los
-- esquemas auth / control_escolar / public.
-- NO correr con `prisma migrate deploy`: la cadena de migraciones de Prisma
-- está en MySQL. Ejecutar a mano (DBeaver, pgAdmin o psql).
--
-- Cada vez que un alumno pide su código en la sección "Asistencia" se crea
-- una fila aquí. El código dura 10 minutos. Cuando la ESP32 lo manda al
-- backend y es válido, se marca como usado y se crea (o actualiza) el
-- registro en control_escolar."Asistencia" con asistio = true.
-- ==========================================================

CREATE TABLE IF NOT EXISTS "control_escolar"."codigo_asistencia" (
  "id_codigo"      SERIAL       NOT NULL,
  "id_usuario"     INTEGER      NOT NULL,
  "id_inscripcion" INTEGER      NOT NULL,
  "id_horario"     INTEGER      NOT NULL,
  "codigo"         VARCHAR(6)   NOT NULL,
  "fecha_sesion"   VARCHAR(10)  NOT NULL,          -- 'YYYY-MM-DD' en hora de CDMX
  "creado_en"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expira_en"      TIMESTAMP(3) NOT NULL,
  "usado_en"       TIMESTAMP(3),
  "id_asistencia"  INTEGER,
  "dispositivo"    VARCHAR(60),
  CONSTRAINT "codigo_asistencia_pkey" PRIMARY KEY ("id_codigo")
);

CREATE INDEX IF NOT EXISTS "codigo_asistencia_codigo_usado_en_idx"
  ON "control_escolar"."codigo_asistencia" ("codigo", "usado_en");

CREATE INDEX IF NOT EXISTS "codigo_asistencia_id_usuario_fecha_sesion_idx"
  ON "control_escolar"."codigo_asistencia" ("id_usuario", "fecha_sesion");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'codigo_asistencia_id_usuario_fkey') THEN
    ALTER TABLE "control_escolar"."codigo_asistencia"
    ADD CONSTRAINT "codigo_asistencia_id_usuario_fkey"
    FOREIGN KEY ("id_usuario") REFERENCES "auth"."Usuario"("id_usuario")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'codigo_asistencia_id_inscripcion_fkey') THEN
    ALTER TABLE "control_escolar"."codigo_asistencia"
    ADD CONSTRAINT "codigo_asistencia_id_inscripcion_fkey"
    FOREIGN KEY ("id_inscripcion") REFERENCES "control_escolar"."Inscripcion"("id_inscripcion")
    ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'codigo_asistencia_id_horario_fkey') THEN
    ALTER TABLE "control_escolar"."codigo_asistencia"
    ADD CONSTRAINT "codigo_asistencia_id_horario_fkey"
    FOREIGN KEY ("id_horario") REFERENCES "control_escolar"."Horario"("id_horario")
    ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'codigo_asistencia_id_asistencia_fkey') THEN
    ALTER TABLE "control_escolar"."codigo_asistencia"
    ADD CONSTRAINT "codigo_asistencia_id_asistencia_fkey"
    FOREIGN KEY ("id_asistencia") REFERENCES "control_escolar"."Asistencia"("id_asistencia")
    ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Permisos para los roles creados en Schedmaster_Script.sql (si existen).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grp_entrenador') THEN
    GRANT SELECT, INSERT, UPDATE ON "control_escolar"."codigo_asistencia" TO grp_entrenador;
    GRANT USAGE, SELECT ON SEQUENCE "control_escolar"."codigo_asistencia_id_codigo_seq" TO grp_entrenador;
  END IF;
END $$;
