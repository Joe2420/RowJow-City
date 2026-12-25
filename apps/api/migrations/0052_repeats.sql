-- Tasks that come back on a schedule. Each run is an ordinary task, made on its day.
CREATE TABLE task_repeats (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL,
  purpose       text NOT NULL DEFAULT '',
  department_id uuid NOT NULL REFERENCES departments(id),
  project_id    uuid REFERENCES projects(id),
  every         text NOT NULL CHECK (every IN ('day','week','month')),
  -- All dates count from the first one, so "the 31st" survives a short month.
  first_on      date NOT NULL,
  next_on       date NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  last_task_id  uuid REFERENCES tasks(id),
  runs          int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  removed_at    timestamptz
);
GRANT SELECT, INSERT, UPDATE ON task_repeats TO rowjow_app;

-- tasks.dependencies (since 0001) lists the tasks a task waits for. This marks one that has been handed
-- to an agent and starts by itself once they are accepted.
ALTER TABLE tasks ADD COLUMN start_when_ready boolean NOT NULL DEFAULT false;
