-- Phase 3: link Town agents to their Paperclip runtime agents, and announce
-- every new audit event so the API can stream it live to the Town and console.

ALTER TABLE agents ADD COLUMN runtime_agent_id text UNIQUE;   -- Paperclip agent id, once provisioned

CREATE FUNCTION audit_events_after_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('rowjow_audit', NEW.seq_no::text);
  RETURN NULL;
END $$;

CREATE TRIGGER audit_events_notify AFTER INSERT ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_after_insert();

-- Tasks: who reviewed, and a lookup for the board.
ALTER TABLE tasks ADD COLUMN reviewed_by text;
CREATE INDEX tasks_status ON tasks (status);
