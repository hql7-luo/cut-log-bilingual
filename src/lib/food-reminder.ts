import type { StepIndex } from "./steps.ts";
import { calendarStats } from "./calendar.ts";
import { shiftDay } from "./dates.ts";
import { MEALS, recordsOf, type Meal, type Profile, type Row } from "./model.ts";
import { foodTotals } from "./nutrition.ts";

const mainMeals = ["breakfast", "lunch", "dinner"] as const;
const minimumHistory = 5;
const materialKcal = 200;

type DailyFood = { kcal: number; uncomputed: number; meals: Record<Meal, number>; present: Set<Meal> };
type ReviewReason = "missing-meal" | "low-intake" | "large-deficit" | "missing-nutrition";
export type FoodReviewSnapshot = { day: string; mealKcal: number[]; mealNames: Meal[]; uncomputed: number; trainingKcal: number | null };

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Review yesterday using real records only. The history window ends before the date being reviewed.
export function reviewYesterdayFood(rows: Row[], profile: Profile, today: string, steps?: StepIndex) {
  const yesterday = shiftDay(today, -1);
  const start = shiftDay(yesterday, -28);
  const personal = rows.filter(({ sample }) => !sample);
  const days = new Map<string, DailyFood>();
  for (const { payload } of recordsOf(personal, "food")) {
    if (payload.day < start || payload.day > yesterday) continue;
    const log = days.get(payload.day) ?? {
      kcal: 0, uncomputed: 0, meals: { breakfast: 0, lunch: 0, dinner: 0, snack: 0 }, present: new Set<Meal>(),
    };
    const kcal = foodTotals(payload)?.total.kcal;
    log.present.add(payload.meal);
    if (kcal === undefined) log.uncomputed++;
    else { log.kcal += kcal; log.meals[payload.meal] += kcal; }
    days.set(payload.day, log);
  }

  const intake = days.get(yesterday);
  if (!intake) return null;
  const [stats] = calendarStats(personal, profile, yesterday, yesterday, today, undefined, steps).days;
  if (stats.foodMarked) return null;

  const confirmed = new Set(recordsOf(personal, "food_day")
    .filter(({ payload }) => payload.complete !== false).map(({ payload }) => payload.day));
  const valid = [...days].filter(([date, log]) => date < yesterday && !log.uncomputed && log.kcal > 0);
  const completeHistory = valid.filter(([date]) => confirmed.has(date));
  const history = (completeHistory.length >= minimumHistory ? completeHistory : valid.filter(([date, log]) =>
    confirmed.has(date) || mainMeals.filter((meal) => log.meals[meal] >= 150).length >= 2)).map(([, log]) => log);
  const enoughHistory = history.length >= minimumHistory;
  const mainCount = mainMeals.filter((meal) => intake.meals[meal] >= 150).length;
  const missedMeal = enoughHistory && mainCount >= 2 ? mainMeals.find((meal) => {
    if (intake.present.has(meal)) return false;
    const usual = history.map((log) => log.meals[meal]).filter((kcal) => kcal >= 150);
    return usual.length / history.length >= .8 && intake.meals.snack < median(usual) * .75;
  }) : undefined;
  const typicalKcal = enoughHistory ? median(history.map((log) => log.kcal)) : null;

  let reason: ReviewReason;
  if (intake.uncomputed > 0) reason = "missing-nutrition";
  else if (missedMeal) reason = "missing-meal";
  else if (typicalKcal !== null && intake.kcal < typicalKcal * .66 && typicalKcal - intake.kcal >= 350) reason = "low-intake";
  else if (stats.estimatedBalance !== null && stats.estimatedBalance > 1_000) reason = "large-deficit";
  else return null;

  const snapshot: FoodReviewSnapshot = { day: yesterday, mealKcal: MEALS.map((meal) => intake.meals[meal]),
    mealNames: MEALS.filter((meal) => intake.meals[meal] >= 150), uncomputed: intake.uncomputed, trainingKcal: stats.energy?.training ?? null };
  return { reason, missedMeal, snapshot, canConfirm: stats.kcal !== null && stats.uncomputedFood === 0, deficit: stats.estimatedBalance };
}

// Ignore cosmetic edits and changing historical averages when deciding whether to ask again.
export function wasFoodReviewHandled(current: FoodReviewSnapshot, previous: FoodReviewSnapshot | null) {
  return !!previous && current.day === previous.day && current.uncomputed === previous.uncomputed
    && current.mealNames.join() === previous.mealNames?.join()
    && current.mealKcal.reduce((difference, kcal, i) => difference + Math.abs(kcal - (previous.mealKcal?.[i] ?? 0)), 0) < materialKcal
    && Math.abs((current.trainingKcal ?? 0) - (previous.trainingKcal ?? 0)) < materialKcal;
}
