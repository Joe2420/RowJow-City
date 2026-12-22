-- joe, 20 Dec 2026: a project only needs a name. Research fills in what the
-- owner leaves empty; the Town copies the accepted answers into the empty
-- fields once (fill_applied_at), never over what the owner wrote.
ALTER TABLE projects
  ADD COLUMN fill_task_id uuid REFERENCES tasks(id),
  ADD COLUMN fill_applied_at timestamptz;
