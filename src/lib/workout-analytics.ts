import { analyticsRows } from "./analytics.ts";
import { isDay, shiftDay, weekStart } from "./dates.ts";
import type { Language } from "./locale.ts";
import { MUSCLES, workoutMuscles, type LogRow } from "./model.ts";

const durationBucket = (day: string) => ({ day, minutes: [0, 0, 0], timed: 0, untimed: 0 });

// Keep recorded durations in minutes and format only the displayed values.
export function formatWorkoutDuration(minutes: number, language: Language, compact = false) {
  const total = Math.round(minutes);
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (language === "en") return hours ? `${hours}h${rest ? `${compact ? "" : " "}${rest}m` : ""}` : `${total}m`;
  return hours ? `${hours}${compact ? "时" : "小时"}${rest ? `${rest}分` : ""}` : `${total}${compact ? "分" : "分钟"}`;
}

// Use regular half-hour or whole-hour increments for readable axes.
export function workoutDurationTicks(peak: number) {
  const step = [30, 60, 120, 180, 240, 360, 480, 720].find((candidate) => peak <= candidate * 4)
    ?? Math.ceil(peak / 240) * 60;
  const intervals = Math.max(2, Math.ceil(peak / step));
  return Array.from({ length: intervals + 1 }, (_, i) => i * step);
}

// Accumulate the selected Monday–Sunday week alongside the existing weekly totals.
export function workoutAnalytics(rows: LogRow<"workout">[], today: string, muscleRange: "week" | 7 | 30, dailyStart = weekStart(today)) {
  const start = weekStart(today);
  const workouts = analyticsRows(rows)
    .map(({ payload }) => payload).filter((workout) => isDay(workout.day) && workout.day <= today);
  const countDays = (from: string) => new Set(workouts.filter(({ day }) => day >= from).map(({ day }) => day)).size;
  const buckets = Array.from({ length: 8 }, (_, i) => durationBucket(shiftDay(start, (i - 7) * 7)));
  const days = Array.from({ length: 7 }, (_, i) => durationBucket(shiftDay(dailyStart, i)));
  const byWeek = new Map(buckets.map((bucket) => [bucket.day, bucket]));
  const byDay = new Map(days.map((bucket) => [bucket.day, bucket]));
  const from = muscleRange === "week" ? start : shiftDay(today, 1 - muscleRange);
  const muscleDates = new Map(MUSCLES.map((muscle) => [muscle, new Set<string>()]));
  for (const workout of workouts) {
    if (workout.kind === "strength" && workout.day >= from) {
      for (const muscle of workoutMuscles(workout)) muscleDates.get(muscle)?.add(workout.day);
    }
    const kind = workout.kind === "strength" ? 0 : workout.kind === "basketball" ? 1 : 2;
    for (const bucket of [byWeek.get(weekStart(workout.day)), byDay.get(workout.day)]) {
      if (!bucket) continue;
      if (workout.minutes === null || !Number.isFinite(workout.minutes) || workout.minutes < 0) {
        bucket.untimed++;
      } else {
        bucket.minutes[kind] += workout.minutes;
        bucket.timed++;
      }
    }
  }
  return { buckets, days, week: countDays(shiftDay(today, -6)), month: countDays(shiftDay(today, -29)),
    muscles: MUSCLES.map((muscle) => ({ muscle, days: muscleDates.get(muscle)!.size })) };
}
