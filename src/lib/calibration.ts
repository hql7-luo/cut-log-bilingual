import { calendarStats } from "./calendar.ts";
import { dayIndex, shiftDay } from "./dates.ts";
import { type CalibrationWindow, type Profile, type Row } from "./model.ts";
import { datedWeighIns, type WeighIn } from "./trends.ts";

export type CalibrationReason = "food-coverage" | "weight-coverage" | "workout-coverage" | "invalid-estimate";

// This conversion is a rough energy-balance heuristic for a weight trend over several weeks.
const KCAL_PER_KG = 7700;
const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

// A Theil–Sen slope uses the median of date-separated pairs to reduce the influence of individual weigh-ins.
function weightSlope(weights: WeighIn[], days: CalibrationWindow) {
  const measurements = weights.map(({ day, kg }) => ({ index: dayIndex(day), kg }));
  const minGap = Math.floor(days / 4);
  const slopes: number[] = [];
  for (let first = 0; first < measurements.length; first++) {
    for (let last = first + 1; last < measurements.length; last++) {
      const gap = measurements[last].index - measurements[first].index;
      if (gap >= minGap) slopes.push((measurements[last].kg - measurements[first].kg) / gap);
    }
  }
  slopes.sort((a, b) => a - b);
  const mid = Math.floor(slopes.length / 2);
  return slopes.length % 2 ? slopes[mid] : (slopes[mid - 1] + slopes[mid]) / 2;
}

// Both halves need measurements, and the first and last must cover most of the window.
function weightCoverage(weights: WeighIn[], mid: string, days: CalibrationWindow, minimum: number) {
  if (weights.length < minimum) return false;
  const earlier = weights.filter(({ day }) => day < mid).length;
  const span = dayIndex(weights[weights.length - 1].day) - dayIndex(weights[0].day);
  return earlier >= minimum / 2 && weights.length - earlier >= minimum / 2 && span >= Math.floor(days * 2 / 3);
}

// Estimate the window's average TDEE and the baseline that can receive separate workout calories.
export function calibrateTdee(rows: Row[], profile: Profile, today: string, days: CalibrationWindow) {
  const end = shiftDay(today, -1);
  const start = shiftDay(today, -days);
  const mid = shiftDay(start, days / 2);
  const personal = rows.filter(({ sample }) => !sample);
  const calendar = calendarStats(personal, profile, start, end, today);
  const complete = calendar.days.filter(({ foodComplete }) => foodComplete);
  const weights = datedWeighIns(personal).filter(({ day }) => day >= start && day <= end);
  const requiredFoodDays = Math.ceil(days * 0.8);
  const requiredWeightDays = days === 14 ? 6 : 10;
  const averageIntake = complete.length ? average(complete.map(({ kcal }) => kcal!)) : null;
  const slope = weightCoverage(weights, mid, days, requiredWeightDays) ? weightSlope(weights, days) : null;
  const weightChangeKgPerWeek = slope === null ? null : slope * 7;
  const missingTrainingDays = calendar.days.filter(({ energy }) => (energy?.unestimatedWorkouts ?? 0) > 0).length;
  const averageTraining = average(calendar.days.map(({ energy }) => energy!.loggedTraining));

  const result = { days, start, end, completeFoodDays: complete.length, requiredFoodDays, averageIntake,
    weightDays: weights.length, requiredWeightDays, weightChangeKgPerWeek, averageTraining, missingTrainingDays,
    estimatedTdee: null as number | null, suggestion: null as { tdee: number; baseline: number } | null,
    reason: null as CalibrationReason | null };
  if (averageIntake === null || complete.length < requiredFoodDays) return { ...result, reason: "food-coverage" as const };
  if (slope === null) return { ...result, reason: "weight-coverage" as const };
  const tdee = Math.round(averageIntake - slope * KCAL_PER_KG);
  if (!Number.isFinite(tdee) || tdee <= 0) return { ...result, reason: "invalid-estimate" as const };
  if (missingTrainingDays > 0) return { ...result, estimatedTdee: tdee, reason: "workout-coverage" as const };
  const baseline = Math.round(tdee - averageTraining);
  if (baseline <= 0) return { ...result, estimatedTdee: tdee, reason: "invalid-estimate" as const };
  return { ...result, estimatedTdee: tdee, suggestion: { tdee, baseline } };
}

export type CalibrationResult = ReturnType<typeof calibrateTdee>;
