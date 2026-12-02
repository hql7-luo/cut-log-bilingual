import assert from "node:assert/strict";
import test from "node:test";
import { parseBackup } from "../src/lib/backup.ts";
import { CATALOG } from "../src/lib/catalog.ts";
import { recordsCsv } from "../src/lib/export.ts";
import { draftMealItem, recurringMeals, validMealCombination } from "../src/lib/meal-shortcuts.ts";
import { fromSpec } from "../src/lib/nutrition.ts";

const today = "2026-12-02";
const meal = (day, sample = false, amount = 100) => CATALOG.slice(0, 2).map((spec, index) => ({
  kind: "food", id: day + index, sample, payload: { ...fromSpec(spec, amount, "g"), day, meal: "lunch", time: index },
}));

test("recent meals count distinct dates, keep recent portions and exclude sample data from personal suggestions", () => {
  const matches = recurringMeals([...meal("2026-11-28"), ...meal("2026-11-29", false, 140), ...meal("2026-11-30", true, 999),
    ...meal(today)], today);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].count, 2);
  assert.equal(matches[0].items[0].amount, 140);
  assert.equal(matches[0].items[0].day, undefined);
});

test("meal combinations round-trip in JSON and CSV without creating logged food", () => {
  const payload = { name: "Fixture lunch", meal: "lunch", items: meal("2026-11-28").map(({ payload }) => draftMealItem(payload)) };
  const record = { kind: "meal_combo", id: "fixture-combination", payload };
  const parsed = parseBackup({ format: "daybaseline-backup", version: 3, createdAt: today + "T19:00:00Z", scope: "account",
    data: { records: [record], nights: [], reports: [], steps: [] } }, "account");
  assert.equal(validMealCombination(payload), true);
  assert.equal(parsed.data.records.length, 1);
  assert.equal(parsed.data.records[0].payload.items[1].spec.name, payload.items[1].spec.name);
  assert.match(recordsCsv([record], "en"), /meal_combo/);
});
