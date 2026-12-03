import type { StepIndex } from "./steps.ts";
import { calendarStats } from "./calendar.ts";
import { shiftDay } from "./dates.ts";
import { MEALS, type Meal, type Profile, type Row } from "./model.ts";

const materialKcal = 200;
export type FoodReviewSnapshot = { day: string; mealKcal: number[]; mealNames: Meal[]; uncomputed: number; trainingKcal: number | null };

// Surface only the shared classifier's concrete omissions, once per meaningful change.
export function reviewYesterdayFood(rows: Row[], profile: Profile, today: string, steps?: StepIndex) {
  const yesterday = shiftDay(today, -1);
  const [stats] = calendarStats(rows.filter(({ sample }) => !sample), profile, yesterday, yesterday, today, undefined, steps).days;
  const { reason, missedMeal, mealKcal } = stats.foodAssessment;
  if (!reason || stats.foodMarked || stats.foodManualReview) return null;
  const snapshot: FoodReviewSnapshot = { day: yesterday, mealKcal, mealNames: MEALS.filter((_, index) => mealKcal[index] >= 150),
    uncomputed: stats.uncomputedFood, trainingKcal: stats.energy?.training ?? null };
  return { reason, missedMeal, snapshot, canConfirm: stats.kcal !== null && stats.uncomputedFood === 0, deficit: stats.foodAssessmentDeficit };
}

export function wasFoodReviewHandled(current: FoodReviewSnapshot, previous: FoodReviewSnapshot | null) {
  return !!previous && current.day === previous.day && current.uncomputed === previous.uncomputed
    && current.mealNames.join() === previous.mealNames?.join()
    && current.mealKcal.reduce((difference, kcal, i) => difference + Math.abs(kcal - (previous.mealKcal?.[i] ?? 0)), 0) < materialKcal
    && Math.abs((current.trainingKcal ?? 0) - (previous.trainingKcal ?? 0)) < materialKcal;
}
