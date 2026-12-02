import type { StepIndex } from "./steps.ts";
import { analyticsRows, mean } from "./analytics.ts";
import { calendarStats } from "./calendar.ts";
import { dayIndex, isDay, shiftDay, weekStart } from "./dates.ts";
import { recordsOf, type BodyMeasurement, type Profile, type Row } from "./model.ts";
import { datedWeighIns } from "./trends.ts";

export type ProgressRange = 30 | 90 | "all";

export function weeklyProgress(rows: Row[], profile: Profile, today: string, range: ProgressRange, steps?: StepIndex) {
  const source = analyticsRows(rows);
  const end = shiftDay(today, -1);
  const weighIns = datedWeighIns(source).filter(({ day }) => day <= end);
  const foodDates = recordsOf(source, "food").map(({ payload }) => payload.day).filter((day) => isDay(day) && day <= end).sort();
  const start = range === "all" ? [foodDates[0], weighIns[0]?.day].filter(Boolean).sort()[0] ?? end : shiftDay(end, 1 - range);
  const weights = new Map(weighIns.map(({ day, kg }) => [day, kg]));
  const { days } = calendarStats(source, profile, start, end, today, undefined, steps);
  const groups = new Map<string, typeof days>();
  for (const day of days) {
    const monday = weekStart(day.day);
    const week = groups.get(monday);
    if (week) week.push(day);
    else groups.set(monday, [day]);
  }
  const weeks = [...groups.values()].map((slots) => {
    const deficits = slots.flatMap(({ estimatedBalance }) => estimatedBalance === null ? [] : [estimatedBalance]);
    const readings = slots.flatMap(({ day }) => weights.has(day) ? [{ day, kg: weights.get(day)! }] : []);
    return {
      start: slots[0].day, end: slots.at(-1)!.day, days: slots.length,
      deficit: mean(deficits), kg: mean(readings.map(({ kg }) => kg)),
      foodDays: slots.filter(({ kcal }) => kcal !== null).length,
      balanceDays: deficits.length, completeFood: slots.filter(({ foodComplete }) => foodComplete).length,
      weightDays: readings.length, weightSpread: readings.length > 1 ? dayIndex(readings.at(-1)!.day) - dayIndex(readings[0].day) : 0,
    };
  });
  const comparable = weeks.filter((week) => week.days === 7 && week.weightDays >= 3 && week.weightSpread >= 3);
  const change = comparable.length > 1 ? comparable.at(-1)!.kg! - comparable[0].kg! : null;
  const matchedWeeks = comparable.filter(({ balanceDays }) => balanceDays >= 3).length;
  return { weeks, change, matchedWeeks, days: days.length,
    foodDays: weeks.reduce((total, week) => total + week.foodDays, 0),
    weightDays: weighIns.filter(({ day }) => day >= start).length };
}

export const BODY_SOURCES = ["tape", "scale", "clinic", "other"] as const;

export function validBodyMeasurement(item: BodyMeasurement, today: string) {
  const within = (value: number | undefined, min: number, max: number) =>
    value === undefined || (Number.isFinite(value) && value >= min && value <= max);
  return isDay(item.day) && item.day <= today && BODY_SOURCES.includes(item.source)
    && (item.waist !== undefined || item.fat !== undefined) && within(item.waist, 20, 350) && within(item.fat, 1, 80);
}

export function measuredTrend(items: BodyMeasurement[], metric: "waist" | "fat", source: BodyMeasurement["source"], today: string) {
  const dates = new Map<string, number>();
  for (const item of items) {
    const value = item[metric];
    if (item.source === source && value !== undefined && validBodyMeasurement(item, today)) dates.set(item.day, value);
  }
  return [...dates].sort(([a], [b]) => a.localeCompare(b)).map(([day, value]) => ({ day, value }));
}
