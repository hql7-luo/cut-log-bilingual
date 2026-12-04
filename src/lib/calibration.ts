import { calendarStats } from "./calendar.ts";
import { dayIndex, shiftDay } from "./dates.ts";
import { activeCalibration, KCAL_PER_KG } from "./energy.ts";
import { eventsInRange } from "./health-events.ts";
import { type CalibrationWindow, type Profile, type Row } from "./model.ts";
import { effectiveSteps, validStepCount, type StepIndex } from "./steps.ts";
import { datedWeighIns, type WeighIn } from "./trends.ts";

export type CalibrationReason = "food-coverage" | "weight-coverage" | "workout-coverage" | "invalid-estimate"
  | "cross-check" | "window-disagreement" | "food-representativeness" | "weight-variation" | "health-context" | "activity-shift";

const average = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;

// A Theil–Sen slope uses the median of date-separated pairs to reduce the influence of individual weigh-ins.
function weightSlope(weights: WeighIn[], days: number) {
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
function weightCoverage(weights: WeighIn[], mid: string, days: number, minimum: number) {
  if (weights.length < minimum) return false;
  const earlier = weights.filter(({ day }) => day < mid).length;
  const span = dayIndex(weights[weights.length - 1].day) - dayIndex(weights[0].day);
  return earlier >= minimum / 2 && weights.length - earlier >= minimum / 2 && span >= Math.floor(days * 2 / 3);
}

// Require spread-out readings and reuse the calibration slope for longer trends.
export function measuredWeightSlope(weights: WeighIn[], start: string, days: 14 | 30 | 90) {
  const minimum = days === 14 ? 6 : days === 30 ? 10 : 22;
  return weightCoverage(weights, shiftDay(start, days / 2), days, minimum) ? weightSlope(weights, days) : null;
}

// Estimate the window's average TDEE and the baseline that can receive separate workout calories.
export function calibrateTdee(rows: Row[], profile: Profile, today: string, days: CalibrationWindow, sample = false, steps?: StepIndex) {
  const end = shiftDay(today, -1);
  const start = shiftDay(today, -days);
  const selected = rows.filter((row) => Boolean(row.sample) === sample);
  const calendar = calendarStats(selected, profile, start, end, today, undefined, steps);
  // Preserve the calibration evidence standard. Smart days are available for review only.
  const complete = calendar.days.filter(({ foodCompletion }) => foodCompletion === "manual");
  const smartFoodDays = calendar.days.filter(({ foodCompletion }) => foodCompletion === "smart").length;
  const weights = datedWeighIns(selected).filter(({ day }) => day >= start && day <= end);
  const requiredFoodDays = Math.ceil(days * 0.8);
  const requiredWeightDays = days === 14 ? 6 : 10;
  const averageIntake = complete.length ? average(complete.map(({ kcal }) => kcal!)) : null;
  const uncertainFoodDays = complete.filter(({ kcal, uncertainKcal }) => kcal && uncertainKcal >= kcal / 2).length;
  const intakeRangeOffsets = complete.length ? {
    low: average(complete.map(({ kcalLowOffset }) => kcalLowOffset)),
    high: average(complete.map(({ kcalHighOffset }) => kcalHighOffset)),
  } : null;
  const slope = measuredWeightSlope(weights, start, days);
  const foodRepresentative = [0, 1].every((half) => {
    const slice = calendar.days.slice(half * days / 2, (half + 1) * days / 2);
    return slice.filter(({ foodCompletion }) => foodCompletion === "manual").length >= Math.ceil(slice.length * .7);
  });
  const weekend = calendar.days.filter(({ day }) => [0, 6].includes(new Date(day + "T00:00:00Z").getUTCDay()));
  const hasWeekendCoverage = weekend.filter(({ foodCompletion }) => foodCompletion === "manual").length >= Math.ceil(weekend.length * .65);
  const anomaly = slope === null ? null : weightVariation(weights, slope);
  const weightChangeKgPerWeek = slope === null ? null : slope * 7;
  const missingTrainingDays = calendar.days.filter(({ energy }) => (energy?.unestimatedWorkouts ?? 0) > 0).length;
  const averageTraining = average(calendar.days.map(({ energy }) => energy!.loggedTraining));

  // Only separate walking when the entire window has final observations, including recorded zeros.
  const completeStepDays = calendar.days.filter(({ day }) => {
    const step = steps?.get(day);
    return step?.is_final && validStepCount(effectiveSteps(step));
  }).length;
  const unseparatedStepDays = calendar.days.filter(({ energy }) => energy?.walkingEstimate.kcal == null).length;
  const walkingAdjustment = completeStepDays === days && unseparatedStepDays === 0 ? Math.round(average(
    calendar.days.map(({ energy }) => energy!.walkingEstimate.kcal!))) : undefined;

  const result = { days, start, end, completeFoodDays: complete.length, smartFoodDays, requiredFoodDays, averageIntake, uncertainFoodDays, intakeRangeOffsets,
    weightDays: weights.length, requiredWeightDays, weightChangeKgPerWeek, averageTraining, missingTrainingDays, completeStepDays, unseparatedStepDays, walkingAdjustment,
    foodRepresentative: foodRepresentative && hasWeekendCoverage, anomaly,
    estimatedTdee: null as number | null, suggestion: null as { tdee: number; baseline: number; walkingAdjustment?: number } | null,
    reason: null as CalibrationReason | null };
  if (averageIntake === null || complete.length < requiredFoodDays) return { ...result, reason: "food-coverage" as const };
  if (slope === null) return { ...result, reason: "weight-coverage" as const };
  const tdee = Math.round(averageIntake - slope * KCAL_PER_KG);
  if (!Number.isFinite(tdee) || tdee <= 0) return { ...result, reason: "invalid-estimate" as const };
  if (missingTrainingDays > 0) return { ...result, estimatedTdee: tdee, reason: "workout-coverage" as const };
  const baseline = Math.round(tdee - averageTraining - (walkingAdjustment ?? 0));
  if (baseline <= 0) return { ...result, estimatedTdee: tdee, reason: "invalid-estimate" as const };
  return { ...result, estimatedTdee: tdee, suggestion: walkingAdjustment === undefined ? { tdee, baseline } : { tdee, baseline, walkingAdjustment } };
}

// Flag abrupt changes and repeated departures from the robust slope without deleting weigh-ins.
export function weightVariation(weights: WeighIn[], slope: number) {
  const base = weights[0];
  const sorted = weights.map(({ day, kg }) => kg - slope * (dayIndex(day) - dayIndex(base.day))).sort((a, b) => a - b);
  const midpoint = (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  const outlying = sorted.filter((value) => Math.abs(value - midpoint) > Math.max(.8, base.kg * .01)).length;
  const latest = weights.at(-1)!;
  const recent = Math.abs(latest.kg - slope * (dayIndex(latest.day) - dayIndex(base.day)) - midpoint) > Math.max(.8, base.kg * .01);
  return { outlying, recent, elevated: recent || outlying >= Math.max(2, Math.ceil(weights.length / 4)) };
}

function contextDays(rows: Row[], start: string, end: string) {
  const events = eventsInRange(rows, start, end).filter(({ payload }) => ["illness", "travel", "schedule"].includes(payload.category));
  const eventDays = new Set<string>();
  for (const { payload } of events) {
    for (let day = payload.start > start ? payload.start : start; day <= payload.end && day <= end; day = shiftDay(day, 1)) eventDays.add(day);
  }
  return { days: eventDays.size, types: [...new Set(events.map(({ payload }) => payload.category))] };
}

// Compare the first completed window after a prior confirmation with the trend actually recorded.
function previousPrediction(rows: Row[], profile: Profile, today: string, steps?: StepIndex) {
  const history = profile.energyCalibrations ?? [];
  const earliestEnd = shiftDay(today, -14);
  const entry = [...history].reverse().find(({ fromDay, formula }) => !formula && fromDay <= earliestEnd);
  if (!entry || activeCalibration(profile, entry.fromDay) !== entry) return null;
  const end = shiftDay(entry.fromDay, 13);
  if (history.some(({ fromDay }) => fromDay > entry.fromDay && fromDay <= end)) return null;
  const observed = datedWeighIns(rows).filter(({ day }) => day >= entry.fromDay && day <= end);
  const slope = measuredWeightSlope(observed, entry.fromDay, 14);
  if (slope === null) return null;
  const days = calendarStats(rows, profile, entry.fromDay, end, today, undefined, steps).days;
  const reliable = days.flatMap(({ shortfall, energy }) => shortfall === null || energy?.unestimatedWorkouts ? [] : [shortfall]);
  if (reliable.length < 12) return null;
  const predicted = -average(reliable) * 7 / KCAL_PER_KG;
  return { from: entry.fromDay, days: reliable.length, predicted, observed: slope * 7, error: predicted - slope * 7 };
}

export function reviewTdeeCalibrations(rows: Row[], profile: Profile, today: string, sample = false, steps?: StepIndex) {
  const selected = rows.filter((row) => Boolean(row.sample) === sample);
  const raw = ([14, 30] as const).map((days) => calibrateTdee(selected, profile, today, days, sample, steps));
  const [short, long] = raw;
  const gap = short.estimatedTdee === null || long.estimatedTdee === null ? null : Math.abs(short.estimatedTdee - long.estimatedTdee);
  const baselineGap = short.suggestion && long.suggestion
    ? Math.abs(short.suggestion.tdee - short.averageTraining - long.suggestion.tdee + long.averageTraining) : null;
  const priorTraining = (long.averageTraining * 30 - short.averageTraining * 14) / 16;
  const trainingChange = Math.round(short.averageTraining - priorTraining);
  const stepsBetween = (start: string, end: string) => {
    const values: number[] = [];
    for (let day = start; day <= end; day = shiftDay(day, 1)) {
      const row = steps?.get(day);
      if (row?.is_final && validStepCount(effectiveSteps(row))) values.push(effectiveSteps(row));
    }
    const expected = dayIndex(end) - dayIndex(start) + 1;
    return values.length >= Math.ceil(expected * .7) ? average(values) : null;
  };
  const earlierSteps = stepsBetween(long.start, shiftDay(short.start, -1));
  const recentSteps = stepsBetween(short.start, short.end);
  const stepChange = earlierSteps === null || recentSteps === null ? null : Math.round(recentSteps - earlierSteps);
  const activityShift = Math.abs(trainingChange) >= 120 || (stepChange !== null && Math.abs(stepChange) >= 2500
    && Math.abs(stepChange) >= earlierSteps! * .35);
  const events = contextDays(selected, long.start, long.end);
  const active = activeCalibration(profile, today);
  const historyCheck = previousPrediction(selected, profile, today, steps);
  const disagreement = gap !== null && gap > 200 || baselineGap !== null && baselineGap > 200;
  return raw.map((result): CalibrationResult => {
    const other = result.days === 14 ? long : short;
    const reason: CalibrationReason | null = result.reason ?? (
      result.anomaly?.elevated || other.anomaly?.elevated ? "weight-variation"
        : !result.foodRepresentative || (other.suggestion && !other.foodRepresentative) ? "food-representativeness"
          : events.days >= 4 ? "health-context" : !other.suggestion ? "cross-check"
            : disagreement ? "window-disagreement" : activityShift ? "activity-shift" : null);
    const sameWalkingBasis = result.walkingAdjustment !== undefined && other.walkingAdjustment !== undefined;
    const proposed = result.suggestion;
    let suggestion = null;
    let limited = false;
    if (!reason && proposed) {
      const walkingAdjustment = sameWalkingBasis ? result.walkingAdjustment : undefined;
      const baseline = Math.round(proposed.tdee - result.averageTraining - (walkingAdjustment ?? 0));
      const priorOnSameBasis = active ? active.baseline + (active.walkingAdjustment ?? 0) - (walkingAdjustment ?? 0) : null;
      const move = priorOnSameBasis === null ? 0 : baseline - priorOnSameBasis;
      const limit = priorOnSameBasis === null ? 0 : Math.min(200, Math.round(priorOnSameBasis * .08));
      const correction = priorOnSameBasis === null ? 0 : move - Math.max(-limit, Math.min(limit, move));
      limited = correction !== 0;
      suggestion = { baseline: baseline - correction, tdee: proposed.tdee - correction,
        ...(walkingAdjustment === undefined ? {} : { walkingAdjustment }) };
    }
    const confidence = reason ? "low" : events.days || result.completeFoodDays < result.days * .9
      || result.anomaly?.outlying || result.uncertainFoodDays >= result.completeFoodDays / 2 ||
      (result.intakeRangeOffsets ? result.intakeRangeOffsets.high - result.intakeRangeOffsets.low >= 150 : false) || (gap ?? 0) > 100 || Math.abs(historyCheck?.error ?? 0) > .25 ? "moderate" : "supported";
    return { ...result, walkingAdjustment: sameWalkingBasis ? result.walkingAdjustment : undefined,
      reason, suggestion, review: { confidence, gap, trainingChange, stepChange, events, historyCheck, limited } };
  });
}

export type CalibrationResult = Omit<ReturnType<typeof calibrateTdee>, "reason" | "suggestion"> & {
  reason: CalibrationReason | null;
  suggestion: { baseline: number; tdee: number; walkingAdjustment?: number } | null;
  review?: { confidence: "low" | "moderate" | "supported"; gap: number | null; trainingChange: number; stepChange: number | null;
    events: ReturnType<typeof contextDays>; historyCheck: ReturnType<typeof previousPrediction>; limited: boolean };
};
