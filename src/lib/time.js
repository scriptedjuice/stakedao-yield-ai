// @ts-check
export const DAY = 86_400;
export const WEEK = 7 * DAY;

export const nowSec = () => Math.floor(Date.now() / 1000);

/** Начало текущей эпохи Curve: четверг 00:00 UTC (unix 0 — четверг). */
export const epochStart = (t = nowSec()) => Math.floor(t / WEEK) * WEEK;
export const nextEpoch = (t = nowSec()) => epochStart(t) + WEEK;

/** Самое раннее разумное время: проект создан 2026-11-30. */
const BUILD_TS = Date.parse('2026-11-30T00:00:00Z') / 1000;

/**
 * Время системы правдоподобно: не раньше даты сборки и не раньше последнего сохранённого цикла (минус минута).
 * У Raspberry Pi нет часов на батарейке: после отключения света время до синхронизации NTP может быть 1970 г. или
 * моментом прошлого выключения — тогда расписание и возраст данных врут.
 */
export function clockIsSane(now, lastKnownTs) {
  if (now < BUILD_TS) return false;
  if (lastKnownTs && now < lastKnownTs - 60) return false;
  return true;
}

export const isoUtc = (t) => new Date(t * 1000).toISOString().replace('.000Z', 'Z');
export const ageMinutes = (t, now = nowSec()) => Math.max(0, Math.round((now - t) / 60));
