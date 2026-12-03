import { shiftDay } from "./dates.ts";
import { MEALS, recordsOf, type Meal, type Row } from "./model.ts";
import { foodTotals } from "./nutrition.ts";

export const FOOD_HISTORY_DAYS = 28;
const mainMeals = ["breakfast", "lunch", "dinner"] as const;

export type FoodCompletion = "manual" | "smart" | "review" | "unrecorded";
export type FoodReviewReason = "missing-meal" | "low-intake" | "large-deficit" | "missing-nutrition";
type MealDay = { kcal: number; uncomputed: number; meals: Record<Meal, number>; present: Set<Meal> };

export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Use the same saved entries and portions for completeness and meal suggestions.
export function foodHistory(rows: Row[], start: string, end: string, mealOnly?: Meal) {
  const days = new Map<string, MealDay>();
  for (const { payload } of recordsOf(rows, "food")) {
    if (payload.day < start || payload.day > end || (mealOnly && payload.meal !== mealOnly)) continue;
    const log = days.get(payload.day) ?? {
      kcal: 0, uncomputed: 0, meals: { breakfast: 0, lunch: 0, dinner: 0, snack: 0 }, present: new Set<Meal>(),
    };
    const kcal = foodTotals(payload)?.total.kcal;
    log.present.add(payload.meal);
    if (kcal === undefined) log.uncomputed++;
    else { log.kcal += kcal; log.meals[payload.meal] += kcal; }
    days.set(payload.day, log);
  }
  return days;
}

// Measure probable omissions against the person's past patterns and known burn.
export function assessFoodDay(day: string, days: Map<string, MealDay>, marked: ReadonlyMap<string, boolean>,
  deficit: number | null, goalMax: number, enabled: boolean, ended: boolean): {
    status: FoodCompletion; reason?: FoodReviewReason; missedMeal?: Meal; mealKcal: number[];
  } {
  const log = days.get(day);
  const mealKcal = MEALS.map((meal) => log?.meals[meal] ?? 0);
  if (!log) return { status: "unrecorded", mealKcal };
  if (log.uncomputed) return { status: "review", reason: "missing-nutrition", mealKcal };
  if (marked.get(day) === true) return { status: "manual", mealKcal };
  if (!ended || marked.get(day) === false) return { status: "review", mealKcal };
  const start = shiftDay(day, -FOOD_HISTORY_DAYS);
  const valid = [...days].filter(([date, item]) => date >= start && date < day && !item.uncomputed && item.kcal > 0 && marked.get(date) !== false);
  const confirmed = valid.filter(([date]) => marked.get(date) === true);
  const known = (confirmed.length >= 5 ? confirmed : valid.filter(([date, item]) =>
    marked.get(date) === true || MEALS.filter((meal) => item.meals[meal] >= 150).length >= 2)).map(([, item]) => item);
  const typical = known.length >= 5 ? median(known.map((item) => item.kcal)) : null;
  const missedMeal = typical !== null && log.kcal < typical * .9 ? mainMeals.find((meal) => {
    if (log.present.has(meal)) return false;
    const usual = known.map((item) => item.meals[meal]).filter((kcal) => kcal >= 150);
    return usual.length / known.length >= .8 && log.meals.snack < median(usual) * .75;
  }) || undefined : undefined;
  if (missedMeal) return { status: "review", reason: "missing-meal", missedMeal, mealKcal };
  if (typical !== null && log.kcal < typical * .66 && typical - log.kcal >= 350) {
    return { status: "review", reason: "low-intake", mealKcal };
  }
  if (deficit !== null && deficit > Math.max(1_000, goalMax + 250)) return { status: "review", reason: "large-deficit", mealKcal };
  return { status: enabled && deficit !== null && log.kcal > 0 ? "smart" : "review", mealKcal };
}
