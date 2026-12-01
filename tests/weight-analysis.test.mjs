import assert from "node:assert/strict";
import test from "node:test";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { parseLocal } from "../src/lib/parse-food.ts";
import { analyzeWeight } from "../src/lib/weight-analysis.ts";

const today = "2026-12-01";
const profile = { ...DEFAULT_PROFILE, age: 25, goalWeight: 74, goalDay: "2027-03-15" };
const day = (offset) => shiftDay(today, offset);
const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 0 });
const trend = (weekly, count = 90) => Array.from({ length: count }, (_, i) =>
  row("weight", day(-i), { day: day(-i), kg: 79 + i * weekly / 7 }));
const analyze = (rows) => analyzeWeight(rows, profile, today, [], false, false);
const intake = parseLocal("200g 米饭")[0];
const meals = (confirmed) => Array.from({ length: 26 }, (_, i) => {
  const date = day(-i - 1);
  return [row("food", date, { ...intake, day: date, meal: "lunch", time: 0 }),
    ...(confirmed ? [row("food_day", date, { day: date, complete: true })] : [])];
}).flat();

test("forecast requires recent, dispersed weigh-ins and never assumes zero intake", () => {
  const sparse = analyze(trend(.6, 3));
  assert.equal(sparse.status, "insufficient");
  assert.equal(sparse.forecast, null);
  assert.equal(sparse.energy.estimatedAverage, null);
  assert.equal(sparse.energy.estimatedDays, 0);
  assert.equal(analyze(trend(.6).slice(8)).forecast, null);
});

test("sustained pace yields a date range and comparison while preserving goals", () => {
  const result = analyze(trend(.6));
  assert.equal(result.status, "on-track");
  assert.ok(Math.abs(result.loss - .6) < .01);
  assert.ok(result.forecast.from < result.forecast.to);
  assert.ok(result.deadline.maxDays >= result.deadline.minDays);
  assert.deepEqual(result.windows.map(({ count }) => count), [14, 30, 90]);
  assert.ok(result.progress > 0);
  assert.ok(result.advice.includes("maintain"));
  assert.equal(analyze(trend(1.2)).status, "fast");
  assert.equal(profile.goalWeight, 74);
});

test("plateau requires confirmed coverage and is suppressed after training shifts and weight spikes", () => {
  const partial = analyze([...trend(0), ...meals(false)]);
  assert.equal(partial.energy.estimatedDays, 26);
  assert.equal(partial.energy.confirmedDays, 0);
  assert.equal(partial.status, "slow");
  const complete = [...trend(0), ...meals(true)];
  assert.equal(analyze(complete).status, "plateau");
  assert.equal(analyze(complete).forecast, null);
  assert.notEqual(analyze([...complete, row("workout", "recent", {
    day: today, kind: "basketball", minutes: 120, exercises: [],
  })]).status, "plateau");
  const spike = complete.map((r) => r.kind === "weight" && r.id === today ? { ...r, payload: { day: today, kg: 80.1 } } : r);
  assert.notEqual(analyze(spike).status, "plateau");
});
