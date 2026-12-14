-- Townhall autopilot (joe, 14 Dec 2026): "make the townhall the place where
-- agents go to after work is done for approval, only if really necessary i'll
-- approve otherwise it should be answered by the townhall then continue the
-- work, they should all be having something to do to improve or get more income".
--
-- The Town calls a Townhall by itself when approved work is waiting, and
-- approves follow-ups the Chief of Staff and the Auditor agree on, if they
-- need no approval gate. Everything behind a gate, anything the Auditor
-- dissents on, and every "decide" item still waits for joe. Idle departments
-- get a small improvement or income task. All paced against the model budget.

CREATE TABLE townhall_settings (
  id                      boolean PRIMARY KEY DEFAULT true CHECK (id),   -- exactly one row
  autopilot               boolean NOT NULL DEFAULT true,
  idle_work               boolean NOT NULL DEFAULT true,
  max_auto_tasks_per_day  smallint NOT NULL DEFAULT 4 CHECK (max_auto_tasks_per_day BETWEEN 0 AND 20),
  updated_by              text NOT NULL DEFAULT 'system:seed',
  updated_at              timestamptz NOT NULL DEFAULT now()
);
INSERT INTO townhall_settings DEFAULT VALUES;

-- Who decided a proposal: 'owner' or 'townhall' (the autopilot). NULL while pending.
ALTER TABLE townhall_proposals ADD COLUMN decided_by text CHECK (decided_by IS NULL OR decided_by IN ('owner', 'townhall'));
-- Why an undecided proposal is waiting for joe (shown in his list).
ALTER TABLE townhall_proposals ADD COLUMN waiting_reason text NOT NULL DEFAULT '';

GRANT SELECT, UPDATE ON townhall_settings TO rowjow_app;
