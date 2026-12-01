// @ts-check
import { readFileSync, existsSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { configSchema, envSchema } from './schema.js';

export class ConfigError extends Error {}

function issues(err) {
  return err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

/**
 * Загружает .env (через process.env, файл .env читает node --env-file или loadDotEnv) и config.yaml.
 * @param {{ env?: Record<string, string|undefined>, yamlText?: string, yamlPath?: string }} [opts]
 */
export function loadConfig(opts = {}) {
  const yamlText = opts.yamlText ?? readFileSync(opts.yamlPath ?? 'config.yaml', 'utf8');
  const c = configSchema.safeParse(parseYaml(yamlText));
  if (!c.success) throw new ConfigError(`config.yaml: ${issues(c.error)}`);
  const e = envSchema.safeParse(opts.env ?? process.env);
  if (!e.success) throw new ConfigError(`.env: ${issues(e.error)}`);
  return { cfg: c.data, env: e.data };
}

/**
 * Проверяет, что заданы нужные переменные; в ошибке — только имена, без значений (конституция: секреты не печатаются).
 * @param {Record<string, any>} env
 * @param {string[]} names
 */
export function requireEnv(env, names) {
  const missing = names.filter((n) => {
    const v = env[n];
    return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
  });
  if (missing.length) throw new ConfigError(`не заданы переменные окружения: ${missing.join(', ')}`);
}

/**
 * Модели ресерча OpenRouter в порядке приоритета: OPENROUTER_MODEL (список через запятую) важнее config.yaml
 * (research.model + research.fallback_models). Первая недоступна → пробуется следующая.
 * @param {{ OPENROUTER_MODEL?: string }} env @param {{ model: string, fallback_models?: string[] }} research
 * @returns {string[]}
 */
export function researchModels(env, research) {
  const fromEnv = String(env.OPENROUTER_MODEL ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const list = fromEnv.length ? fromEnv : [research.model, ...(research.fallback_models ?? [])];
  return [...new Set(list.filter(Boolean))];
}

/** Подгружает .env в process.env, если файл есть (без перезаписи уже заданных переменных). */
export function loadDotEnv(path = '.env') {
  if (existsSync(path)) process.loadEnvFile(path);
}
