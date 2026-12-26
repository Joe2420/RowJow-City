-- Where an agent is in its task: what it already has (a plan, pages read, a draft), so that
-- after a stop it goes on from there instead of paying for the same model calls again.
-- One row per task; it goes when the work is handed in or the task is over.
CREATE TABLE task_saved_steps (
  task_id  uuid PRIMARY KEY REFERENCES tasks(id),
  agent_id uuid NOT NULL REFERENCES agents(id),
  -- Hash of what was asked when it was saved: another question starts over.
  asked    text NOT NULL,
  step     text NOT NULL CHECK (length(step) BETWEEN 1 AND 200),
  state    jsonb NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON task_saved_steps TO rowjow_app;
