// @ts-check
// Settings (data-model.md Settings): ключ-значение, начальные значения из config.yaml, меняются командой /set.
import { GRADES } from '../domain/grades.js';

/** Допустимые ключи, парсер и диапазон. */
export const SETTINGS = {
  max_payback_days: { parse: Number, check: (v) => v > 0 && v <= 30 },
  apy_tolerance: { parse: Number, check: (v) => v >= 0 && v <= 0.05 },
  min_swap_profit_usd: { parse: Number, check: (v) => v >= 0 && v <= 100_000 },
  min_pharos_grade: { parse: String, check: (v) => GRADES.includes(v) && v !== 'NR' },
  max_price_impact: { parse: Number, check: (v) => v > 0 && v <= 0.05 },
  slippage_bps: { parse: (s) => parseInt(s, 10), check: (v) => Number.isInteger(v) && v >= 1 && v <= 500 },
  top_n_candidates: { parse: (s) => parseInt(s, 10), check: (v) => Number.isInteger(v) && v >= 1 && v <= 20 },
  allow_worse_risk: { parse: (s) => s === true || s === 'true', check: (v) => typeof v === 'boolean' },
  notifications_paused_until: { parse: Number, check: (v) => Number.isFinite(v) && v >= 0 },
  dedupe_hours: { parse: Number, check: (v) => v > 0 && v <= 24 * 30 },
  risk_premium_per_step: { parse: Number, check: (v) => Number.isFinite(v) && v >= 0 && v <= 1 },
  horizon_days: { parse: Number, check: (v) => Number.isFinite(v) && v >= 1 && v <= 90 },
};

/** @param {import('../config/schema.js').AppConfig} cfg */
export function defaultSettings(cfg) {
  return {
    ...cfg.rule,
    min_pharos_grade: cfg.risk.min_pharos_grade,
    allow_worse_risk: false,
    notifications_paused_until: 0,
  };
}

export class SettingsError extends Error {}

/** @param {import('./index.js').Db} db @param {Record<string, any>} defaults */
export function settingsRepo(db, defaults) {
  return {
    all() {
      const out = { ...defaults };
      for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
        if (SETTINGS[key]) out[key] = JSON.parse(value);
      }
      return out;
    },
    /** @param {string} key @param {string|number|boolean} raw */
    set(key, raw) {
      const spec = SETTINGS[key];
      if (!spec) throw new SettingsError(`неизвестная настройка ${key}`);
      const v = spec.parse(raw);
      if (!spec.check(v)) throw new SettingsError(`недопустимое значение для ${key}: ${raw}`);
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(key, JSON.stringify(v));
      return v;
    },
    /** Служебные значения (ключи с «_», например время последнего предупреждения) — не настройки пользователя. */
    getInternal(key) {
      const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(`_${key}`);
      return r ? JSON.parse(r.value) : null;
    },
    setInternal(key, value) {
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(`_${key}`, JSON.stringify(value));
    },
  };
}
