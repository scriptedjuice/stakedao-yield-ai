-- «На грани»: исключён только из-за оценки Pharos на 1–2 ступени ниже порога (показ в /top, без предложений).
ALTER TABLE risk_assessments ADD COLUMN near_miss INTEGER NOT NULL DEFAULT 0;
-- TVL пула Curve (фильтр минимального TVL и ликвидность выхода); tvl_usd — доля StakeDao (TVL волта).
ALTER TABLE yield_snapshots ADD COLUMN pool_tvl_usd REAL;
