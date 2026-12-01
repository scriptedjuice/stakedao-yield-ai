// @ts-check
import { z } from 'zod';
import { GRADES } from '../domain/grades.js';

const grade = z.enum(/** @type {[string, ...string[]]} */ (GRADES));
const frac = z.number().min(0).max(1);

export const configSchema = z.object({
  schedule: z.object({ hourly: z.string(), epoch_forecast: z.string(), epoch_actual: z.string() }),
  ttl_minutes: z.object({
    pharos: z.number().positive(),
    default: z.number().positive(),
    quote: z.number().positive(),
  }),
  universe: z.object({
    chain_id: z.literal(1),
    min_tvl_usd: z.number().min(0),
    stable_only: z.boolean(),
    position_usd: z.number().positive().default(10_000),
  }),
  risk: z.object({
    min_pharos_grade: grade,
    block_flags: z.array(z.string()),
    source_mismatch_pp: frac.default(0.005),
    rewards_spike_share: frac.default(0.7),
    tvl_drop_14d: z.number().max(0).default(-0.3),
    new_pool_days: z.number().int().positive().default(14),
  }),
  rule: z.object({
    max_payback_days: z.number().positive(),
    apy_tolerance: frac,
    min_swap_profit_usd: z.number().min(0),
    max_price_impact: frac,
    slippage_bps: z.number().int().min(1).max(500),
    top_n_candidates: z.number().int().min(1).max(20),
    dedupe_hours: z.number().positive(),
    risk_premium_per_step: frac.default(0.015),
    horizon_days: z.number().min(1).max(90).default(7),
    enso_min_credits: z.number().int().min(0).default(10_000),
  }),
  research: z.object({
    lookback_days: z.number().int().positive(),
    cache_hours: z.number().positive(),
    model: z.string(),
    fallback_models: z.array(z.string()).default([]),
    max_requests_per_day: z.number().int().positive().default(40),
  }),
  sources: z.object({ required: z.array(z.string()), optional: z.array(z.string()) }),
});

const csvInts = z
  .string()
  .optional()
  .transform((s) =>
    (s || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .map(Number)
      .filter(Number.isFinite),
  );
const opt = z
  .string()
  .optional()
  .transform((s) => (s && s.trim()) || undefined);

export const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: opt,
  TELEGRAM_ALLOWED_CHAT_IDS: csvInts,
  ENSO_API_KEY: opt,
  OPENROUTER_API_KEY: opt,
  OPENROUTER_MODEL: opt,
  ETH_RPC_URL: opt,
  ETH_RPC_FALLBACK_URL: opt,
  WALLETCONNECT_PROJECT_ID: opt,
  PUBLIC_BASE_URL: opt,
  LINK_SECRET: opt,
  PORT: z.coerce.number().int().default(8080),
  DATA_DIR: z.string().default('./data'),
});

/** @typedef {z.infer<typeof configSchema>} AppConfig */
/** @typedef {z.infer<typeof envSchema>} AppEnv */
