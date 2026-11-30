import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, requireEnv, ConfigError } from '../../src/config/index.js';

const YAML = `
schedule: { hourly: "5 * * * *", epoch_forecast: "0 20 * * 3", epoch_actual: "30 0 * * 4" }
ttl_minutes: { pharos: 120, default: 120, quote: 2 }
universe: { chain_id: 1, min_tvl_usd: 500000, stable_only: true, position_usd: 10000 }
risk: { min_pharos_grade: "C+", block_flags: [depeg], source_mismatch_pp: 0.005, rewards_spike_share: 0.7, tvl_drop_14d: -0.3, new_pool_days: 14 }
rule: { max_payback_days: 2, apy_tolerance: 0.005, min_swap_profit_usd: 5, max_price_impact: 0.003, slippage_bps: 30, top_n_candidates: 5, dedupe_hours: 24 }
research: { lookback_days: 14, cache_hours: 12, model: "x" }
sources: { required: [stakedao], optional: [] }
`;

test('loads config.yaml and env with defaults', () => {
  const { cfg, env } = loadConfig({ env: { TELEGRAM_ALLOWED_CHAT_IDS: '1, 2' }, yamlText: YAML });
  assert.equal(cfg.risk.min_pharos_grade, 'C+');
  assert.equal(cfg.rule.max_payback_days, 2);
  assert.equal(env.PORT, 8080);
  assert.equal(env.DATA_DIR, './data');
  assert.deepEqual(env.TELEGRAM_ALLOWED_CHAT_IDS, [1, 2]);
});

test('invalid config.yaml is rejected with the field path', () => {
  const bad = YAML.replace('min_pharos_grade: "C+"', 'min_pharos_grade: "Z"');
  assert.throws(
    () => loadConfig({ env: {}, yamlText: bad }),
    (e) => e instanceof ConfigError && /min_pharos_grade/.test(e.message),
  );
});

test('requireEnv names missing variables and never prints values', () => {
  const env = { ENSO_API_KEY: 'secret-value-123', TELEGRAM_BOT_TOKEN: '' };
  assert.throws(
    () => requireEnv(env, ['ENSO_API_KEY', 'TELEGRAM_BOT_TOKEN', 'ETH_RPC_URL']),
    (e) =>
      e instanceof ConfigError &&
      /TELEGRAM_BOT_TOKEN/.test(e.message) &&
      /ETH_RPC_URL/.test(e.message) &&
      !/ENSO_API_KEY/.test(e.message) &&
      !/secret-value-123/.test(e.message),
  );
  assert.doesNotThrow(() => requireEnv(env, ['ENSO_API_KEY']));
});

test('research models: OPENROUTER_MODEL comma list (priority order) overrides config.yaml', async () => {
  const { researchModels } = await import('../../src/config/index.js');
  const research = { model: 'a:free', fallback_models: ['b:free'] };
  assert.deepEqual(researchModels({ OPENROUTER_MODEL: undefined }, research), ['a:free', 'b:free']);
  assert.deepEqual(
    researchModels(
      { OPENROUTER_MODEL: 'nvidia/nemotron-3-ultra-550b-a55b:free, nvidia/nemotron-3.5-super-vl:free' },
      research,
    ),
    ['nvidia/nemotron-3-ultra-550b-a55b:free', 'nvidia/nemotron-3.5-super-vl:free'],
  );
  assert.deepEqual(
    researchModels({ OPENROUTER_MODEL: 'x:free,,x:free' }, research),
    ['x:free'],
    'dedupe, no empties',
  );
});
