-- US5: брайбы Votemarket за голоса по гейджу волта (USD за текущую неделю) и конец последней кампании.
ALTER TABLE yield_snapshots ADD COLUMN bribes_weekly_usd REAL;
ALTER TABLE yield_snapshots ADD COLUMN bribes_end INTEGER;
