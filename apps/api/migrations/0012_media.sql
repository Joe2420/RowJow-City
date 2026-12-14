-- Phase 7, second new department: Video and Media.
-- The Producer writes a script for a short narrated video; the Town voices it
-- (Kokoro, on the owner's PC) and renders it with FFmpeg in a container with
-- no network. Every render is kept with its exact script, so the Auditor and
-- the owner review exactly what was made. Nothing is published from the Town:
-- media.publish stays behind gate G2.

CREATE TABLE task_media_renders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id      uuid NOT NULL REFERENCES tasks(id),
  agent_id     uuid NOT NULL REFERENCES agents(id),
  version      integer NOT NULL CHECK (version >= 1),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  script       jsonb NOT NULL,
  voice        text NOT NULL,
  script_hash  text NOT NULL,
  ok           boolean NOT NULL,
  duration_ms  integer NOT NULL DEFAULT 0,
  bytes        bigint NOT NULL DEFAULT 0,
  file_sha256  text,
  output_tail  text NOT NULL DEFAULT '',
  runtime_ms   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (task_id, version)
);
CREATE TRIGGER task_media_renders_no_update BEFORE UPDATE OR DELETE ON task_media_renders
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT ON task_media_renders TO rowjow_app;
