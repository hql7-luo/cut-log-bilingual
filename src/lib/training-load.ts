import { workoutMuscles, type Workout } from "./model.ts";
import { workingSets } from "./strength.ts";

// Session purpose controls rotation. Training load is assessed separately.
export function trainingRole(workout: Workout) {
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
  const minutes = workout.minutes ?? 0;
  const substantial = workout.intensity === "vigorous" || minutes >= 30 || sets >= 8
    || (muscles.length > 1 && (minutes >= 25 || sets >= 6));
  if (substantial || role === "accessory") return substantial;
  const noLoadDetails = !minutes && !details.length && !legacy.length;
  return workout.intensity !== "light" && (minutes >= 20 || sets >= 5 || noLoadDetails);
}
