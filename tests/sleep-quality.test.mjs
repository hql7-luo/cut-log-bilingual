import assert from "node:assert/strict";
import test from "node:test";
import { shiftDay } from "../src/lib/dates.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { sleepQuality, sleepStages } from "../src/lib/sleep-quality.ts";
import { recommendTraining } from "../src/lib/training-cycle.ts";

const day = "2026-12-03";
const profile = { ...DEFAULT_PROFILE, sleepGoalMinutes: 450 };
const sample = (daysAgo, details = {}) => {
  const date = shiftDay(day, -daysAgo);
  return { day: date, start_at: date + "T07:30:00Z", end_at: date + "T15:30:00Z",
    asleep_minutes: 450, core_minutes: 250, deep_minutes: 80, rem_minutes: 120, awake_minutes: 24,
    resting_hr: 58, hrv_ms: 52, observed_at: date + "T16:00:00Z", ...details };
};
const prior = Array.from({ length: 13 }, (_, index) => sample(index + 7));

// Partial stages retain null; the measured total anchors the chart.
test("stage sums reconcile small rounding discrepancies and expose unknown minutes", () => {
  const missing = sleepStages(sample(0, { rem_minutes: null }));
  assert.equal(missing.unclassified, 120);
  assert.equal(missing.share.rem, null);
  assert.equal(missing.asleep, 450);
  assert.equal(missing.efficiency, 93.75);
  assert.equal(missing.awake, 24);
  const rounded = sleepStages(sample(0, { rem_minutes: 122 }));
  assert.equal(rounded.rounding, true);
  assert.ok(Math.abs(Object.values(rounded.drawing).reduce((sum, value) => sum + value, 0) - 450) < .01);
  const mismatch = sleepStages(sample(0, { rem_minutes: 145 }));
  assert.equal(mismatch.incompatible, true);
  assert.equal(mismatch.unclassified, 450);
  assert.equal(mismatch.share.rem, null);
  assert.equal(sleepStages(sample(0, { asleep_minutes: 560 })).efficiency, null);
});

test("multi-night personal trends report sustained changes without interpreting one REM estimate", () => {
  const good = [sample(0, { core_minutes: 340, rem_minutes: 30 }), sample(1), sample(2), sample(3), sample(4)];
  const solo = sleepQuality([...prior, ...good], profile, [], day);
  assert.ok(!solo.findings.includes("rem-lower"));
  assert.equal(solo.measures.rem.baseline, 120);
  const lowRem = [0, 1, 2, 3, 4].map((offset) => sample(offset, { core_minutes: 285, rem_minutes: 85 }));
  const repeat = sleepQuality([...prior, ...lowRem], profile, [], day);
  assert.ok(repeat.findings.includes("rem-lower"));
  assert.equal(repeat.recoveryConcern, false);
  assert.notEqual(recommendTraining({ rows: [], profile, nights: [...prior, ...lowRem], day, today: day }).advice, "rest");
});

test("multiple nights of paired vitals or fragmented sleep inform recovery, with coverage and events", () => {
  const weak = [0, 1, 2, 3, 4].map((offset) => sample(offset, { resting_hr: 66, hrv_ms: 36,
    start_at: shiftDay(day, -offset) + "T06:30:00Z", awake_minutes: 66 }));
  const rows = [{ kind: "health_event", id: "qa-event", payload: {
    start: shiftDay(day, -1), end: day, category: "travel", title: "Synthetic",
  } }];
  const trend = sleepQuality([...prior, ...weak], profile, rows, day);
  assert.deepEqual(trend.findings.slice(0, 2), ["vitals", "continuity"]);
  assert.deepEqual(trend.context.events, ["travel"]);
  assert.equal(trend.recoveryConcern, true);
  assert.equal(trend.windows[0].nights, 5);
  assert.equal(sleepQuality([], profile, rows, day).findings[0], "limited");
});
