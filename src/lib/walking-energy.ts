import type { Workout } from "./model.ts";
import { effectiveSteps, validStepCount, type StepDay } from "./steps.ts";

// Reserve ordinary movement and limit the effect of outlying estimates in a daily snapshot.
const BASELINE_STEPS = 5_000;
const MAX_EXTRA_STEPS = 10_000;
const WORKOUT_STEPS_PER_MINUTE = 100;
const KM_PER_STEP = 0.00065;
const NET_KCAL_PER_KG_KM = 0.5;

export type WalkingEstimate = {
  kcal: number | null;
  reason: "missing" | "partial" | "overlap" | "reserve" | "weight" | "estimated";
};

// Daily totals cannot reliably separate walking from sessions with overlapping footfalls.
export function estimateExtraWalking(row: StepDay | undefined, workouts: Workout[], day: string, today: string,
  weight: number | null): WalkingEstimate {
  if (!row || row.day !== day || day > today || !validStepCount(effectiveSteps(row))) return { kcal: null, reason: "missing" };
  if (!row.is_final && day < today) return { kcal: null, reason: "partial" };
  if (effectiveSteps(row) === 0) return { kcal: 0, reason: "reserve" };
  const sessions = workouts.filter((workout) => workout.day === day);
  let reservedSteps = BASELINE_STEPS;
  for (const session of sessions) {
    const { kind, minutes } = session;
    if ((kind !== "strength" && kind !== "cycling") || minutes === null || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) {
      return { kcal: null, reason: "overlap" };
    }
    reservedSteps += Math.ceil(minutes * WORKOUT_STEPS_PER_MINUTE);
  }
  const extraSteps = Math.min(MAX_EXTRA_STEPS, effectiveSteps(row) - reservedSteps);
  if (extraSteps <= 0) return { kcal: 0, reason: "reserve" };
  if (weight === null || !Number.isFinite(weight) || weight <= 0) return { kcal: null, reason: "weight" };
  return { kcal: Math.round(extraSteps * KM_PER_STEP * weight * NET_KCAL_PER_KG_KM), reason: "estimated" };
}
