-- Эффективный APY на 30 дней (временные награды — только на оплаченный срок) и конец наград — для /top.
ALTER TABLE yield_snapshots ADD COLUMN apy_effective REAL;
ALTER TABLE yield_snapshots ADD COLUMN rewards_end INTEGER;
