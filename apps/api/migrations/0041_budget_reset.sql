-- When the owner tops up model credits mid-month, they can start the monthly cap again.
-- The reset time lets the budget pace spread the fresh cap over the days that are left.
-- cost_entries are never touched: what was really spent stays on record.
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS reset_at timestamptz;
