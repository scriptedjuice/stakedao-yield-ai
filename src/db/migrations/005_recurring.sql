-- Регулярные награды гейджа: устойчивый APR после конца текущего периода (медиана пополнений), для /top.
ALTER TABLE yield_snapshots ADD COLUMN rewards_sustained_apy REAL;
