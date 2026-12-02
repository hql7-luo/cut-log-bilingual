import assert from "node:assert/strict";
import test from "node:test";
import { calendarWorkoutSummary } from "../src/lib/calendar-training.ts";

const workout = (kind, minutes, fields = {}) => ({ day: "2026-11-29", time: 0, kind, minutes,
  exercises: [], note: "", ...fields });

test("calendar summarizes recorded muscles and workout types, deduplicating labels without dropping duration", () => {
  const result = calendarWorkoutSummary([
    workout("strength", 25, { muscles: ["back", "chest"] }),
    workout("strength", 15, { exercises: [{ name: "Row", muscle: "back" }] }),
    workout("basketball", 15), workout("basketball", 45), workout("incline", null),
    workout("other", 15, { activityName: " Basketball " }),
  ], "zh");
  assert.deepEqual(result, { full: "胸 + 背 + 篮球 + 爬坡", compact: "胸 + 背 + 篮球 + 爬坡", minutes: 115, incomplete: true });
});

test("calendar uses explicit extra work and preserves recorded custom cardio names", () => {
  const rows = [workout("strength", 25, { muscles: ["back"], note: "加练（背）" }),
    workout("strength", 12, { muscles: ["back"] }),
    workout("other", 20, { activityName: "Swimming" }), workout("other", 25, { activityName: "swimming" })];
  assert.equal(calendarWorkoutSummary(rows, "zh").full, "加练（背） + Swimming");
  assert.equal(calendarWorkoutSummary([workout("strength", null, { note: "今天没加练" })], "en").full, "Strength");
  assert.equal(calendarWorkoutSummary([workout("strength", null, { note: "加练（背）" })], "zh").full, "加练");
  assert.equal(calendarWorkoutSummary([workout("basketball", 60)], "en").compact, "Bball");
});
