-- Схема по specs/001-stakedao-yield-advisor/data-model.md
-- wei — TEXT, USD и доли — REAL, время — INTEGER (unix сек UTC), адреса — lowercase hex, JSON — TEXT.

CREATE TABLE runs (
  id INTEGER PRIMARY KEY,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('hourly','epoch_forecast','epoch_actual','manual')),
  status TEXT NOT NULL CHECK (status IN ('running','complete','incomplete','failed')),
  sources TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE vaults (
  address TEXT PRIMARY KEY,
  lp_token TEXT NOT NULL,
  gauge TEXT,
  curve_pool TEXT,
  name TEXT NOT NULL,
  coins TEXT NOT NULL DEFAULT '[]',
  is_stable INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','killed_gauge','paused','depeg')),
  first_seen_at INTEGER NOT NULL
);

CREATE TABLE yield_snapshots (
  run_id INTEGER NOT NULL REFERENCES runs(id),
  vault TEXT NOT NULL REFERENCES vaults(address),
  tvl_usd REAL,
  lp_price_usd REAL,
  apy_fees REAL,
  apy_crv REAL,
  apy_extras REAL,
  apy_merkl REAL,
  apy_total_stakedao REAL,
  apy_total_llamabox REAL,
  apy_entry REAL,
  apy_next_epoch REAL,
  temporary_share REAL,
  rewards_runway_weeks REAL,
  tvl_growth_14d REAL,
  sources TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (run_id, vault)
);

CREATE TABLE gauge_rewards (
  run_id INTEGER NOT NULL REFERENCES runs(id),
  gauge TEXT NOT NULL,
  weight_now REAL,
  weight_next REAL,
  inflation_rate TEXT,
  working_supply TEXT,
  votemarket_campaigns TEXT NOT NULL DEFAULT '[]',
  paladin_quests TEXT,
  is_killed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, gauge)
);

CREATE TABLE risk_assessments (
  run_id INTEGER NOT NULL REFERENCES runs(id),
  vault TEXT NOT NULL REFERENCES vaults(address),
  coin_grades TEXT NOT NULL DEFAULT '[]',
  worst_grade TEXT NOT NULL,
  flags TEXT NOT NULL DEFAULT '[]',
  level INTEGER NOT NULL,
  excluded_reason TEXT,
  PRIMARY KEY (run_id, vault)
);

CREATE TABLE wallets (
  address TEXT PRIMARY KEY,
  chat_id INTEGER NOT NULL,
  label TEXT,
  added_at INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE positions (
  id INTEGER PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id),
  wallet TEXT NOT NULL REFERENCES wallets(address),
  vault TEXT NOT NULL REFERENCES vaults(address),
  kind TEXT NOT NULL CHECK (kind IN ('vault','lp_unstaked','curve_gauge')),
  shares TEXT NOT NULL,
  assets TEXT NOT NULL,
  value_usd REAL NOT NULL,
  apy_current REAL,
  UNIQUE (run_id, wallet, vault, kind)
);

CREATE TABLE swap_quotes (
  id INTEGER PRIMARY KEY,
  position_id INTEGER NOT NULL REFERENCES positions(id),
  to_vault TEXT NOT NULL REFERENCES vaults(address),
  route_kind TEXT NOT NULL CHECK (route_kind IN ('route','bundle','manual')),
  amount_in TEXT NOT NULL,
  amount_out TEXT,
  min_amount_out TEXT,
  value_in_usd REAL,
  value_out_usd REAL,
  gas_usd REAL,
  price_impact REAL,
  tx TEXT,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE research_summaries (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,
  tokens TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK (verdict IN ('block','downgrade','neutral','unavailable')),
  items TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  model TEXT,
  cache_until INTEGER NOT NULL
);

CREATE TABLE proposals (
  id INTEGER PRIMARY KEY,
  position_id INTEGER NOT NULL REFERENCES positions(id),
  quote_id INTEGER REFERENCES swap_quotes(id),
  from_vault TEXT NOT NULL REFERENCES vaults(address),
  to_vault TEXT NOT NULL REFERENCES vaults(address),
  rule TEXT NOT NULL CHECK (rule IN ('a_yield','b_swap_profit')),
  apy_from REAL NOT NULL,
  apy_to REAL NOT NULL,
  cost_usd REAL NOT NULL,
  payback_days REAL,
  gain_30d_usd REAL NOT NULL,
  swap_pnl_usd REAL NOT NULL,
  risk_from TEXT NOT NULL,
  risk_to TEXT NOT NULL,
  research_id INTEGER REFERENCES research_summaries(id),
  status TEXT NOT NULL CHECK (status IN ('draft','blocked','sent','rejected','expired','signing','stale','submitted','executed','failed')),
  token_hash TEXT,
  sent_at INTEGER,
  expires_at INTEGER,
  decided_at INTEGER
);

CREATE TABLE executions (
  proposal_id INTEGER NOT NULL REFERENCES proposals(id),
  tx_hash TEXT NOT NULL,
  approve_hashes TEXT NOT NULL DEFAULT '[]',
  received_shares TEXT,
  received_value_usd REAL,
  slippage_vs_quote REAL,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','failed')),
  confirmed_at INTEGER,
  PRIMARY KEY (proposal_id, tx_hash)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX idx_snapshots_vault ON yield_snapshots(vault);
CREATE INDEX idx_proposals_status ON proposals(status);
CREATE INDEX idx_positions_wallet ON positions(wallet);
