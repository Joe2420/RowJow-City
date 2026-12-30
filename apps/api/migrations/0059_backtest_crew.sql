-- The backtest crew (joe, 30 Dec 2026; DECISIONS/0046): three backtest agents
-- instead of one. The strategy hunter and the indicator tester split the old
-- agent's work and run side by side; the critic tries to break what they
-- approve. Each check and each batch records which of them made it. Older rows
-- were made by the single agent ('backtester').

ALTER TABLE strategy_checks ADD COLUMN agent text NOT NULL DEFAULT 'backtester'
  CHECK (agent IN ('backtester', 'strategies', 'indicators', 'critic'));
ALTER TABLE backtest_batches ADD COLUMN agent text
  CHECK (agent IS NULL OR agent IN ('backtester', 'strategies', 'indicators', 'critic'));
