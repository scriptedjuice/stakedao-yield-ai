-- Пулы Curve без волта StakeDao, прошедшие фильтры риска (отдельный список в /top, без предложений перехода).
CREATE TABLE IF NOT EXISTS curve_only_snapshots (
  run_id INTEGER NOT NULL REFERENCES runs(id),
  pool TEXT NOT NULL,
  gauge TEXT NOT NULL,
  name TEXT NOT NULL,
  pool_tvl_usd REAL,
  apy_fees REAL,
  apy_crv REAL,
  apy_rewards REAL,
  apy_total REAL NOT NULL,
  rewards TEXT,
  worst_grade TEXT,
  flags TEXT,
  PRIMARY KEY (run_id, pool)
);
