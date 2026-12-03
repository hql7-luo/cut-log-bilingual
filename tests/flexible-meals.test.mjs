import assert from "node:assert/strict";
import test from "node:test";
import { createBackup, demoBackupData, parseBackup, planLocalRestore } from "../src/lib/backup.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { recordsCsv } from "../src/lib/export.ts";
import { balanceDates, flexibleAdvice, flexibleBalance, flexibleMealChange, flexibleMealOverview } from "../src/lib/flexible-meals.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";

const today = "2026-12-03";
const profile = { ...DEFAULT_PROFILE, age: 30 };
const row = (kind, id, payload) => ({ kind, id, payload, revision: 1, cursor: 1 });
const food = (day, id, kcal) => row("food", id, {
  day, meal: "dinner", name: "Example dinner", time: 0, amount: 1, unit: "serving", grams: null, note: "",
  estimatedPortion: false, lookup: "", spec: kcal === null ? null : {
    name: "Example dinner", source: "manual", basisGrams: null, defaultUnit: "serving", defaultAmount: 1, portions: {},
    base: { kcal, protein: 40, fat: 25, carbs: 120 },
  },
});
const apply = (rows, [change]) => change ? [...rows.filter(({ kind, id }) => kind !== change.kind || id !== change.id),
  row(change.kind, change.id, change.payload)] : rows;

test("updates a date and slot tag without creating or duplicating food", () => {
  const day = shiftDay(today, -2);
  const original = [food(day, "entry", 700)];
  assert.deepEqual(flexibleMealChange(original, day, "lunch", true), []);
  const marked = apply(original, flexibleMealChange(original, day, "dinner", true, "  Dinner with friends  "));
  assert.equal(flexibleMealOverview(marked, today).latest.note, "Dinner with friends");
  assert.equal(flexibleMealOverview(marked, today).daysSince, 2);
  assert.equal(flexibleMealOverview(marked, today).thisWeek, 1);
  assert.deepEqual(flexibleMealChange(marked, day, "dinner", true), []);
  const edited = [food(day, "entry", 830), food(day, "added", 100), marked.at(-1)];
  assert.equal(flexibleMealOverview(edited, today).latest.kcal, 930);
  assert.equal(flexibleMealOverview([food(day, "unrelated", 500), marked.at(-1)], today).latest, null);
  assert.equal(flexibleMealOverview(apply(edited, flexibleMealChange(edited, day, "dinner", false)), today).latest, null);
  const { start, end } = balanceDates("week", today);
  assert.equal(flexibleBalance(original, profile, start, end, today).total, flexibleBalance(marked, profile, start, end, today).total);
});

test("separates complete, partial, missing, live and future days and compares like coverage", () => {
  const day = shiftDay(today, -3);
  const rows = [food(day, "complete", 2600), row("food_day", day, { day, complete: true }),
    food(shiftDay(day, 1), "partial", 1500), food(shiftDay(day, 2), "unusable", null), food(today, "live", 850)];
  const { start, end } = balanceDates("week", today);
  const balance = flexibleBalance(rows, { ...profile, smartFoodCompletion: false }, start, end, today);
  assert.equal(start, "2026-11-30");
  assert.equal(end, "2026-12-06");
  assert.deepEqual(balance.days.map(({ status }) => status), ["confirmed_log", "estimate", "missing", "live", "future", "future", "future"]);
  assert.equal(balance.days[2].kcal, null);
  assert.ok(balance.days.slice(4).every(({ kcal }) => kcal === null));
  assert.ok(balance.days[0].kcal > 0 && balance.days[1].kcal < 0);
  assert.equal(balance.total, balance.days[0].kcal + balance.days[1].kcal);
  assert.deepEqual([balance.recorded, balance.elapsed, balance.confirmedDays, balance.partial], [3, 4, 1, 1]);
  assert.equal(balance.targetDifference, balance.confirmed - balance.comparableTarget.max);
  assert.equal(flexibleAdvice(rows, profile, today, [], false).code, "insufficient");
});

test("preserves user tags and notes through JSON restore and CSV", () => {
  const before = [food(today, "entry", 680)];
  const tagged = apply(before, flexibleMealChange(before, today, "dinner", true, "Example note"));
  const backup = createBackup("demo", demoBackupData(tagged));
  const restored = parseBackup(JSON.parse(JSON.stringify(backup)), "demo");
  const plan = planLocalRestore(restored.data, {});
  assert.equal(plan.additions.find(({ kind }) => kind === "flexible_meal").payload.note, "Example note");
  const csv = recordsCsv(tagged, "en");
  assert.match(csv, /Flexible Meal.*Example note/);
  assert.equal(csv.match(/"680"/g)?.length, 1);
});
