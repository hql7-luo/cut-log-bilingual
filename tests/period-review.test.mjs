import assert from "node:assert/strict";
import { test } from "node:test";
import { monthlyReview, recoveryReview } from "../src/lib/period-review.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";

const today = "2026-12-01";
const profile = { ...DEFAULT_PROFILE, age: 35, sleepGoalMinutes: 480 };
const log = (kind, id, payload) => ({ kind, id, payload, cursor: 1, revision: 1 });
const workout = (day, reps, mode = "dumbbell") => log("workout", day + mode, {
  day, time: 0, kind: "strength", minutes: 55, note: "", exercises: [],
  strengthDetails: [{ exerciseId: "press", muscle: "chest", name: "Press", variant: "flat", mode, dumbbells: 2,
    sets: [{ weight: 100, unit: "lb", reps, warmup: false }] }],
});
const night = (day, asleep, resting = null) => ({ day, asleep_minutes: asleep, resting_hr: resting, hrv_ms: null,
  start_at: shiftDay(day, -1) + "T22:00:00-08:00", end_at: day + "T06:00:00-08:00" });

test("recovery respects comparable exercise setup and does not infer absent readings", () => {
  const rows = [workout("2026-11-23", 9), workout("2026-11-24", 10), workout("2026-11-25", 5, "machine"),
    workout("2026-11-26", 14, "unknown"), workout("2026-11-27", 8, "unknown")];
  const nights = [night("2026-11-24", 470, 52), night("2026-11-25", 510, null)];
  const result = recoveryReview(rows, profile, nights, today, 30);
  assert.equal(result.comparedDays, 1);
  assert.equal(result.strengthDays, 5);
  assert.deepEqual(result.sleep, { count: 1, coefficient: null });
  assert.equal(result.rhr.count, 1);
  assert.equal(result.hrv.count, 0);
  assert.equal(result.deficit.count, 0);
});

test("recovery only shows correlations once observations vary and coverage is sufficient", () => {
  const rows = [], nights = [];
  for (let i = 0; i < 13; i++) {
    const day = shiftDay(today, i - 12);
    rows.push(workout(day, i % 2 ? 8 : 10));
    nights.push(night(day, i % 2 ? 430 : 490, 58));
  }
  const result = recoveryReview(rows, profile, nights, today, "all");
  assert.equal(result.sleep.count, 12);
  assert.equal(result.sleep.coefficient, 1);
  assert.equal(result.rhr.coefficient, null);
  assert.equal(result.met.maintained, 6);
});

test("monthly review respects elapsed days, excludes missing values and keeps calorie coverage separate", () => {
  const rows = [log("weight", "d1", { day: "2026-12-01", kg: 82.8 }),
    log("weight", "future", { day: "2026-12-02", kg: 54 }),
    log("weight", "prior", { day: "2026-11-27", kg: 84 }), workout("2026-12-01", 10)];
  const nights = [night("2026-12-01", 430), night("2026-11-30", 500)];
  const month = monthlyReview(rows, profile, nights, "2026-12-01", today);
  const prior = monthlyReview(rows, profile, nights, "2026-11-01", today);
  assert.equal(month.elapsed, 1);
  assert.equal(month.kg, 82.8);
  assert.equal(month.sleepMinutes, 430);
  assert.equal(month.rhr, null);
  assert.equal(month.deficit, null);
  assert.equal(month.foodDays, 0);
  assert.equal(month.activity.strength.minutes, 55);
  assert.equal(month.activity.cardio.minutes, null);
  assert.equal(prior.elapsed, 30);
  assert.equal(prior.kg, 84);
  assert.equal(prior.sleepMinutes, 500);
});
