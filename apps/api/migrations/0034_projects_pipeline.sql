-- Phase 8 groundwork, economic operations (master prompt: "Every project needs
-- an approved budget, owner, target customer/problem, validation milestone,
-- success metrics, risk register and kill criteria"; "Maintain an opportunity
-- pipeline with evidence, confidence, expected costs, risks, validation steps
-- and decision status"). Ideas become projects only with the owner's click; a
-- project spends only through its own monthly budget, and its stop rule pauses
-- it by itself. Killing stays the owner's decision.

CREATE TABLE opportunities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title            text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  problem          text NOT NULL DEFAULT '',
  customer         text NOT NULL DEFAULT '',
  idea             text NOT NULL DEFAULT '',
  department_id    uuid REFERENCES departments(id),
  -- [{ "note": text, "url": text|null, "taskId": uuid|null }]
  evidence         jsonb NOT NULL DEFAULT '[]',
  confidence       text NOT NULL DEFAULT 'low' CHECK (confidence IN ('low','medium','high')),
  -- Always an estimate, never an actual result.
  expected_cost_eur numeric(12,2) CHECK (expected_cost_eur >= 0),
  expected_upside  text NOT NULL DEFAULT '',
  risks            jsonb NOT NULL DEFAULT '[]',
  validation_steps jsonb NOT NULL DEFAULT '[]',
  status           text NOT NULL DEFAULT 'idea' CHECK (status IN ('idea','researching','validating','approved','parked','dropped')),
  decision_note    text NOT NULL DEFAULT '',
  research_task_id uuid REFERENCES tasks(id),
  project_id       uuid REFERENCES projects(id),
  created_by       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX opportunities_status ON opportunities (status, updated_at DESC);

ALTER TABLE projects
  ADD COLUMN opportunity_id uuid REFERENCES opportunities(id),
  ADD COLUMN owner_name text NOT NULL DEFAULT '',
  ADD COLUMN validation_milestone text NOT NULL DEFAULT '',
  ADD COLUMN monthly_budget_eur numeric(12,2) CHECK (monthly_budget_eur >= 0),
  -- The stop rule: no validation by this date, or this much spent in total, pauses the project.
  ADD COLUMN kill_by date,
  ADD COLUMN max_spend_eur numeric(12,2) CHECK (max_spend_eur >= 0),
  ADD COLUMN validated_at timestamptz,
  ADD COLUMN validation_note text NOT NULL DEFAULT '',
  ADD COLUMN approved_at timestamptz,
  ADD COLUMN status_note text NOT NULL DEFAULT '';
-- 'paused' with a stop-rule note is set by the Town; 'killed' only by the owner (enforced in the API, audited).

GRANT SELECT, INSERT, UPDATE ON opportunities TO rowjow_app;
