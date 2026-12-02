import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { trainingPlan } from "../src/lib/training-plan.ts";

const day = "2026-12-01";
const advice = { target: ["chest"], advice: "strength", light: false, evidence: { consecutive: 0 } };
const identity = { exerciseId: "press", name: "Press", muscle: "chest", mode: "machine", variant: "A" };
const session = (day, reps, variant = "A", weight = 30) => ({
  id: day + variant, revision: 1, cursor: 1, kind: "workout", payload: {
    day, kind: "strength", time: 1, exercises: [],
    strengthDetails: [{ ...identity, variant, sets: [{ weight, unit: "kg", reps }, { weight, unit: "kg", reps }] }],
  },
});

test("training plan compares the same setup and keeps optional progression separate from draft loads", () => {
  const rows = [session("2026-11-20", 8), session("2026-11-25", 10), session("2026-11-28", 11),
    session(day, 6, "B", 80)];
  const plan = trainingPlan(rows, DEFAULT_PROFILE, day, advice);
  const matched = plan.moves.find(({ move }) => move.variant === "A");
  assert.equal(matched.previousDay, "2026-11-28");
  assert.equal(matched.suggestion, "increase-option");
  assert.equal(matched.move.sets[0].weight, 30);
  assert.equal(plan.moves.find(({ move }) => move.variant === "B").suggestion, "maintain");
  const recovery = trainingPlan(rows, DEFAULT_PROFILE, day, { ...advice, advice: "rest", light: true });
  const shortened = recovery.moves.find(({ move }) => move.variant === "A");
  assert.equal(shortened.move.sets.length, 1);
  assert.equal(shortened.previous.sets.length, 2);
  assert.equal(shortened.suggestion, "fewer-sets");
});

test("training uses saved templates before unrecorded favorites and leaves unsupported weight blank", () => {
  const preset = { ...session("2026-11-24", 8), kind: "workout_preset" };
  const favorite = { id: "fly", kind: "strength_exercise", payload: { ...identity, exerciseId: "fly", name: "Fly", unit: "lb" } };
  const { moves } = trainingPlan([preset, favorite], DEFAULT_PROFILE, day, advice);
  assert.equal(moves[0].suggestion, "template");
  assert.equal(moves[1].suggestion, "unrecorded");
  assert.deepEqual(moves[1].move.sets, []);
});
