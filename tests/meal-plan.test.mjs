import assert from "node:assert/strict";
import { test } from "node:test";
import { planNextMeal } from "../src/lib/meal-plan.ts";
import { foodTotals, sum } from "../src/lib/nutrition.ts";

const today = "2026-12-01";
const target = { kcal: 2150, protein: 160, carbs: 225, fat: 65 };
const intake = { kcal: 1520, protein: 107, carbs: 146, fat: 49 };

test("meal ideas offer distinct, editable portions and reuse logged nutrition math", () => {
  const result = planNextMeal([], today, target, intake, 0);
  assert.equal(result.status, "ready");
  assert.ok(result.options.length >= 1 && result.options.length <= 3);
  assert.equal(new Set(result.options.map(({ key }) => key)).size, result.options.length);
  for (const { foods, total } of result.options) {
    assert.ok(total.kcal >= 250 && total.kcal <= result.remaining);
    assert.ok(foods.every((food) => food.amount > 0 && (food.unit !== "g" || food.amount <= 300)));
    assert.deepEqual(total, sum(foods.map((food) => foodTotals(food).total)));
  }
});

test("meal ideas decline tiny budgets and unparsed intake", () => {
  assert.equal(planNextMeal([], today, target, { ...intake, kcal: 1990 }, 0).status, "small");
  assert.equal(planNextMeal([], today, target, intake, 1).status, "unavailable");
  assert.equal(planNextMeal([], today, null, null, 0).status, "unavailable");
});
