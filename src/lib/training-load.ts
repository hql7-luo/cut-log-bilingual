import { shiftDay } from "./dates.ts";
import { isRir, workoutMuscles, type Workout } from "./model.ts";
import { workingSets } from "./strength.ts";

// Session purpose controls rotation. Training load is assessed separately.
export function trainingRole(workout: Workout): "main" | "accessory" | "cardio" {
  if (workout.kind !== "strength") return "cardio";
  if (workout.strengthRole === "main" || workout.strengthRole === "accessory") return workout.strengthRole;
  const muscles = workoutMuscles(workout);
  return muscles.length === 1 && muscles[0] === "core" ? "accessory" : "main";
}

// Use recorded working sets (or legacy set totals), duration, intensity and muscle coverage.
export function strengthRecoveryLoad(workout: Workout, role: "main" | "accessory") {
  const muscles = workoutMuscles(workout);
  const details = (workout.strengthDetails ?? []).filter((move) => Array.isArray(move.sets));
  const legacy = workout.exercises.filter(({ sets }) => Number.isFinite(sets) && sets > 0);
  const sets = details.length ? details.reduce((total, move) => total + workingSets(move).length, 0)
    : legacy.reduce((total, move) => total + move.sets, 0);
  const hardSets = details.reduce((total, move) => total + workingSets(move)
    .filter(({ rir }) => isRir(rir) && rir <= 1).length, 0);
  const minutes = workout.minutes ?? 0;
  const substantial = workout.intensity === "vigorous" || minutes >= 30 || sets >= 8 || hardSets >= 4 || (hardSets >= 2 && minutes >= 20)
    || (muscles.length > 1 && (minutes >= 25 || sets >= 6));
  if (substantial || role === "accessory") return substantial;
  const noLoadDetails = !minutes && !details.length && !legacy.length;
  return workout.intensity !== "light" && (minutes >= 20 || sets >= 5 || noLoadDetails);
}

export function hasRecoveryLoad(workout: Workout, role = trainingRole(workout)) {
  if (role !== "cardio") return strengthRecoveryLoad(workout, role);
  return workout.intensity === "vigorous" || (workout.intensity !== "light"
    && workout.kind !== "walking" && (workout.minutes ?? 0) >= 40);
}

// Count the same distinct training dates in recommendations, reviews and reports.
export function trainingSessions(workouts: Workout[]) {
  const main: Workout[] = [], accessory: Workout[] = [], recovery: Workout[] = [];
  const mainDays = new Set<string>(), recoveryDays = new Set<string>();
  for (const workout of workouts) {
    const role = trainingRole(workout);
    if (role === "main") {
      main.push(workout);
      mainDays.add(workout.day);
    }
    if (role === "accessory") accessory.push(workout);
    if (hasRecoveryLoad(workout, role)) {
      recovery.push(workout);
      recoveryDays.add(workout.day);
    }
  }
  return { logged: workouts.length, main, accessory, recovery, mainDays, recoveryDays };
}

export function precedingMainStreak(days: ReadonlySet<string>, day: string) {
  let streak = 0;
  while (days.has(shiftDay(day, -1 - streak))) streak++;
  return streak;
}
