import type { StepIndex } from "./steps.ts";
import { calendarStats, type CalendarDayStats } from "./calendar.ts";
import { shiftDay } from "./dates.ts";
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
