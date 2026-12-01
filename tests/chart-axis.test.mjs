import assert from "node:assert/strict";
import test from "node:test";
import { chartAxis } from "../src/lib/chart-axis.ts";

test("calorie, workout and recovery axes use regular integer steps", () => {
  for (const [low, high] of [[0, 2084.6], [-375.6, 910.2], [52.2, 69.7], [0, 9], [0, 18.1], [1.05, 2.65], [0, 0]]) {
    const { min, max, ticks } = chartAxis(low, high);
    assert.ok(min <= low && max >= high);
    assert.ok(ticks.length <= 6 && ticks.every(Number.isInteger));
    assert.ok(ticks.slice(1).every((value, index) => value - ticks[index] === ticks[1] - ticks[0]));
    if (low <= 0 && high >= 0) assert.ok(ticks.includes(0));
  }
});

test("narrow weight and body measurements retain meaningful half-unit ticks", () => {
  assert.deepEqual(chartAxis(74.8, 75.7, .5).ticks, [74.5, 75, 75.5, 76]);
  assert.deepEqual(chartAxis(22.6, 22.6, .5).ticks, [22.5, 23]);
});
