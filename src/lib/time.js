// @ts-check
export const DAY = 86_400;
export const WEEK = 7 * DAY;

export const nowSec = () => Math.floor(Date.now() / 1000);

/** Начало текущей эпохи Curve: четверг 00:00 UTC (unix 0 — четверг). */
export const epochStart = (t = nowSec()) => Math.floor(t / WEEK) * WEEK;
export const nextEpoch = (t = nowSec()) => epochStart(t) + WEEK;

export const isoUtc = (t) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
export const ageMinutes = (t, now = nowSec()) => Math.max(0, Math.round((now - t) / 60));
