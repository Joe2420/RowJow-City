-- The Town finds its own ideas (joe's goal: departments that earn, learn and
-- grow without his input). The Chief of Staff suggests ideas at a Townhall, in
-- the same model call as its proposals; the Auditor agrees or disagrees; one
-- research task tests the best one and writes the project plan. Approving the
-- project stays the owner's click.
ALTER TABLE opportunities
  ADD COLUMN meeting_id uuid REFERENCES townhall_meetings(id),
  ADD COLUMN auditor_stance text CHECK (auditor_stance IN ('agree','dissent'));
CREATE INDEX opportunities_meeting ON opportunities (meeting_id) WHERE meeting_id IS NOT NULL;
