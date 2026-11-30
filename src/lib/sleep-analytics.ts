import { dayIndex, shiftDay, todayLA } from "./dates.ts";
import { calendarDays } from "./calendar.ts";
import { mean } from "./analytics.ts";
import { sleepClock, type Night } from "./sleep.ts";

export type RecoveryMetric = "resting_hr" | "hrv_ms" | "core_minutes" | "deep_minutes" | "rem_minutes" | "awake_minutes";

// Position by Pacific wall clock and anchor each row to its wake date.
export function sleepTiming(night: Night) {
  const startAt = new Date(night.start_at);
  const endAt = new Date(night.end_at);
  const elapsed = Math.round((endAt.getTime() - startAt.getTime()) / 60_000);
  if (!Number.isFinite(elapsed) || elapsed <= 0) return null;
  function minuteAt(date: Date) {
    const [h, m] = sleepClock(date.toISOString()).split(":").map(Number);
    return (dayIndex(todayLA(date)) - dayIndex(night.day)) * 1440 + h * 60 + m;
  }
  const start = minuteAt(startAt);
  const end = minuteAt(endAt);
  // An interval within the repeated DST hour can reverse on a wall-clock axis.
  return { start, end, elapsed, repeatedHour: end <= start };
}

export function recoveryTrend(nights: Night[], end: string, days: number, metric: RecoveryMetric) {
  const valueOf = (night: Night | undefined) => {
    const value = night?.[metric];
    const stage = metric.endsWith("_minutes");
    return typeof value === "number" && Number.isFinite(value) && (stage ? value >= 0 : value > 0) ? value : null;
  };
  const byDay = new Map(nights.map((night) => [night.day, night]));
  const slots = calendarDays(shiftDay(end, -29), end).map((day) => ({ day, value: valueOf(byDay.get(day)) }));
  const earlier = slots.slice(0, -7).flatMap(({ value }) => value === null ? [] : [value]);
  const recent = slots.slice(-7).flatMap(({ value }) => value === null ? [] : [value]);
  return { slots: slots.slice(-days), recent: mean(recent), recentCount: recent.length,
    baseline: earlier.length >= 3 ? mean(earlier) : null, baselineCount: earlier.length,
    baselineStart: shiftDay(end, -29), baselineEnd: shiftDay(end, -7) };
}
