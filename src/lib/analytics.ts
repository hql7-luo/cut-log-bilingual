import type { StepIndex } from "./steps.ts";
import { calendarStats, type CalendarDayStats } from "./calendar.ts";
import { dayIndex, shiftDay } from "./dates.ts";
import { recordsOf, type Nutrition, type Profile, type Row } from "./model.ts";
import { foodTotals, normalize } from "./nutrition.ts";

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
}

// Synthetic guest logs must not contribute to personal analytics.
export function analyticsRows<T extends Row>(rows: T[]) {
  const isLog = (row: Row) => row.payload && ["food", "weight", "workout", "food_day"].includes(row.kind);
  return rows.some((row) => !row.sample && isLog(row)) ? rows.filter((row) => !row.sample) : rows;
}

export function nutritionTrend(rows: Row[], profile: Profile, end: string, today: string, count: number, steps?: StepIndex) {
  const start = shiftDay(end, 1 - count);
  const source = analyticsRows(rows);
  const { days } = calendarStats(source, profile, start, end, today, undefined, steps);
  const foods = new Map<string, { name: string; days: Set<string>; kcal: number | null; protein: number | null }>();
  for (const { payload } of recordsOf(source, "food")) {
    if (payload.day < start || payload.day > end) continue;
    const key = normalize(payload.spec?.name || payload.name);
    const entry = foods.get(key) ?? { name: payload.spec?.name || payload.name, days: new Set<string>(), kcal: null, protein: null };
    const nutrition = foodTotals(payload)?.total;
    entry.days.add(payload.day);
    if (nutrition) {
      entry.kcal = (entry.kcal ?? 0) + nutrition.kcal;
      entry.protein = (entry.protein ?? 0) + nutrition.protein;
    }
    foods.set(key, entry);
  }
  return { days, foods: [...foods.values()].map(({ days, ...entry }) => ({ ...entry, frequency: days.size })) };
}

// A partially logged day can show intake, but cannot count as a target evaluation.
export function nutritionSummary(days: CalendarDayStats[], metric: keyof Nutrition, today: string) {
  const recorded = days.filter((day) => day.nutritionIntake !== null);
  const completed = recorded.filter((day) => day.day < today);
  const eligible = completed.filter((day) => day.foodComplete && day.nutritionTarget !== null);
  const met = eligible.filter((day) => {
    const actual = day.nutritionIntake![metric];
    const target = day.nutritionTarget![metric];
    return metric === "kcal" ? actual <= target : metric === "protein" ? actual >= target
      : Math.abs(actual - target) <= target * .1;
  });
  return { recorded: recorded.length, average: mean(completed.map((day) => day.nutritionIntake![metric])),
    complete: eligible.length, met: met.length };
}

export type NutritionViewport = { end: string; days: number };

// Keep short views readable while trimming empty edges of longer date ranges.
export function defaultNutritionViewport(days: CalendarDayStats[]): NutritionViewport {
  const full = { end: days.at(-1)!.day, days: days.length };
  const first = days.findIndex(({ nutritionIntake }) => nutritionIntake !== null);
  const last = days.findLastIndex(({ nutritionIntake }) => nutritionIntake !== null);
  if (days.length <= 7 || first < 0) return full;
  const end = Math.max(6, last);
  return { end: days[end].day, days: Math.max(7, end - first + 1) };
}

export function moveNutritionViewport(view: NutritionViewport, delta: number, first: string, last: string): NutritionViewport {
  const earliestEnd = shiftDay(first, view.days - 1);
  const end = shiftDay(view.end, delta);
  return { days: view.days, end: end < earliestEnd ? earliestEnd : end > last ? last : end };
}

export function zoomNutritionViewport(view: NutritionViewport, days: number, center: string, first: string, last: string): NutritionViewport {
  const start = shiftDay(view.end, 1 - view.days);
  const ratio = view.days > 1 ? Math.max(0, Math.min(1, (dayIndex(center) - dayIndex(start)) / (view.days - 1))) : .5;
  return moveNutritionViewport({ days, end: shiftDay(center, Math.round((days - 1) * (1 - ratio))) }, 0, first, last);
}
