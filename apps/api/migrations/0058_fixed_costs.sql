-- Costs that come back every month or year (a subscription, hosting). The Town books each one in the
-- ledger on its day. It records them only: nothing here pays, orders or cancels anything.
CREATE TABLE fixed_costs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  -- NULL = the Town as a whole.
  department_id uuid REFERENCES departments(id),
  amount        numeric(14,4) NOT NULL CHECK (amount > 0),
  currency      text NOT NULL CHECK (currency IN ('EUR', 'USD')),
  every         text NOT NULL CHECK (every IN ('month', 'year')),
  -- All dates count from the first one, so "the 31st" survives a short month.
  first_on      date NOT NULL,
  next_on       date NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- Ended ones stay, so what they booked can be traced.
  ended_at      timestamptz
);
GRANT SELECT, INSERT, UPDATE ON fixed_costs TO rowjow_app;
