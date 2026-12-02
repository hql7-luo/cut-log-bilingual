import assert from "node:assert/strict";
import { test } from "node:test";
import { stepHistory } from "../src/lib/steps.ts";

test("step coverage keeps explicit zero, partial day, manual correction and missing days distinct", () => {
  const result = stepHistory([
    { day: "2026-11-28", steps: 3000, override_steps: 0, is_final: true },
    { day: "2026-11-29", steps: 8000, override_steps: null, is_final: true },
    { day: "2026-12-01", steps: 300, override_steps: null, is_final: false },
  ], "2026-12-01", 4);
  assert.equal(result.recorded, 3);
  assert.equal(result.complete, 2);
  assert.equal(result.average, 4000);
  assert.equal(result.slots[2].record, undefined);
  assert.equal(stepHistory([], "2026-12-01", 7).average, null);
});
