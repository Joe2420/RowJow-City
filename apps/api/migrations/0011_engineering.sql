-- Phase 7, first new department: Software and Engineering.
-- An Engineer works on a task in its own copy of the repository (a
-- "workspace"), runs checks in a Docker sandbox with no network, and hands in
-- a patch. Nothing reaches GitHub until the Auditor and the owner approve it,
-- and then only as a branch the owner pushes; merging stays with the owner.

CREATE TABLE task_workspaces (
  task_id     uuid PRIMARY KEY REFERENCES tasks(id),
  repo        text NOT NULL,
  branch      text NOT NULL CHECK (branch ~ '^agent/[a-z0-9._/-]{3,80}$'),
  base_sha    text NOT NULL CHECK (base_sha ~ '^[0-9a-f]{40}$'),
  created_by  uuid NOT NULL REFERENCES agents(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  pushed_sha  text,
  pushed_at   timestamptz,
  push_url    text
);

-- Every sandbox run, with the exact state of the changes it checked, so a
-- passing result only counts for the diff it actually ran on.
CREATE TABLE task_code_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id     uuid NOT NULL REFERENCES tasks(id),
  agent_id    uuid NOT NULL REFERENCES agents(id),
  check_name  text NOT NULL CHECK (length(check_name) BETWEEN 1 AND 60),
  diff_hash   text NOT NULL,
  exit_code   integer NOT NULL,
  timed_out   boolean NOT NULL DEFAULT false,
  output_tail text NOT NULL DEFAULT '',
  runtime_ms  integer NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_code_runs_task ON task_code_runs (task_id, created_at);
CREATE TRIGGER task_code_runs_no_update BEFORE UPDATE OR DELETE ON task_code_runs
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_change();

GRANT SELECT, INSERT, UPDATE ON task_workspaces TO rowjow_app;
GRANT SELECT, INSERT ON task_code_runs TO rowjow_app;
