import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emissionUsdWeek,
  crvWithMe,
  dilution,
  baseWithMe,
  entryApy,
  CRV_UNBOOSTED,
} from '../../src/domain/yield.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// Формулы — перенос stable-yield-scout references/formulas.md («С вашим депозитом»)
test('weekly CRV emission in USD', () => {
  // 0.5 $/CRV × 3 CRV/s × 1 % веса × 604800 c
  close(emissionUsdWeek(0.5, 3, 0.01), 0.5 * 3 * 0.01 * 604800);
});

test('native CRV APR with my deposit; empty gauge gives the whole emission to me', () => {
  const e = 10_000; // $/нед
  // working supply $1M, депозит $10k, буст 1 → моя доля 0.4·10k / (1M + 4k)
  close(crvWithMe(e, 1e6, 10_000), (e * 52.1429 * (CRV_UNBOOSTED * 10_000)) / (1e6 + 4_000) / 10_000);
  close(crvWithMe(e, 0, 10_000), (e * 52.1429) / 10_000);
  // буст ограничен 2.5
  close(crvWithMe(e, 1e6, 10_000, 9), crvWithMe(e, 1e6, 10_000, 2.5));
});

test('dilution of an aggregator CRV APR and constant-income streams', () => {
  close(dilution(1e6, 0), 1);
  close(dilution(1e6, 10_000, 2), 1e6 / (1e6 + 0.4 * 2 * 10_000));
  close(baseWithMe(0.05, 1e6, 0), 0.05);
  close(baseWithMe(0.05, 1e6, 1e6), 0.025);
  close(baseWithMe(0.05, 1e6, 0, 2), 0.025);
  close(baseWithMe(0.05, 0, 1000), 0.05);
});

const vault = { apr: { fees: 0.002, crv: 0.01, extras: 0.2, total: 0.212 }, boost: 1.5, tvl: 2e7 };
const gauge = { workingSupply: 1.5e7, lpPrice: 1.0, weightNow: 0.01, weightNext: 0.005, inflationRate: 3 };
const pool = { tvl: 3e7 };

test('entry APY → StakeDao total as deposit → 0', () => {
  const r = entryApy({ vault, gauge, pool, deposit: 1e-9 });
  close(r.total, 0.212, 1e-9);
  close(r.temporaryShare, 0.2 / 0.212, 1e-9);
});

test('entry APY decreases with deposit; parts are diluted by their own denominators', () => {
  const D = 1e6;
  const r = entryApy({ vault, gauge, pool, deposit: D });
  close(r.fees, baseWithMe(0.002, 3e7, D));
  close(r.crv, 0.01 * dilution(1.5e7, D, 1.5));
  close(r.extras, baseWithMe(0.2, 1.5e7, D)); // награды делятся по застейканным ≈ working supply
  close(r.total, r.fees + r.crv + r.extras);
  assert.ok(r.total < 0.212);
});

test('next epoch scales CRV by future/current weight', () => {
  const now = entryApy({ vault, gauge, pool, deposit: 1e-9 });
  const next = entryApy({ vault, gauge, pool, deposit: 1e-9, epoch: 'next' });
  close(next.crv, now.crv * 0.5);
  close(next.fees, now.fees);
});

test('no gauge data: falls back to vault TVL and undiluted CRV', () => {
  const r = entryApy({ vault, gauge: null, pool: null, deposit: 1e-9 });
  close(r.total, 0.212, 1e-9);
});
