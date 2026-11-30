import { analyticsRows } from "./analytics.ts";
import { isDay, shiftDay, weekStart } from "./dates.ts";
import { MUSCLES, workoutMuscles, type LogRow } from "./model.ts";

export function workoutAnalytics(rows: LogRow<"workout">[], today: string, muscleRange: "week" | 7 | 30) {
  const start = weekStart(today);
  const workouts = analyticsRows(rows)
    .map(({ payload }) => payload).filter((workout) => isDay(workout.day) && workout.day <= today);
  const countDays = (from: string) => new Set(workouts.filter(({ day }) => day >= from).map(({ day }) => day)).size;
  const buckets = Array.from({ length: 8 }, (_, i) => ({ day: shiftDay(start, (i - 7) * 7),
    minutes: [0, 0, 0], timed: 0, untimed: 0 }));
  const byWeek = new Map(buckets.map((bucket) => [bucket.day, bucket]));
  const from = muscleRange === "week" ? start : shiftDay(today, 1 - muscleRange);
  const muscleDates = new Map(MUSCLES.map((muscle) => [muscle, new Set<string>()]));
  for (const workout of workouts) {
    if (workout.kind === "strength" && workout.day >= from) {
      for (const muscle of workoutMuscles(workout)) muscleDates.get(muscle)?.add(workout.day);
    }
    const week = byWeek.get(weekStart(workout.day));
    if (!week) continue;
    if (workout.minutes === null || !Number.isFinite(workout.minutes) || workout.minutes < 0) {
      week.untimed++;
      continue;
    }
    const kind = workout.kind === "strength" ? 0 : workout.kind === "basketball" ? 1 : 2;
    week.minutes[kind] += workout.minutes;
    week.timed++;
  }
  return { buckets, week: countDays(shiftDay(today, -6)), month: countDays(shiftDay(today, -29)),
    muscles: MUSCLES.map((muscle) => ({ muscle, days: muscleDates.get(muscle)!.size })) };
}
