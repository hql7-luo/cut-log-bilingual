import assert from "node:assert/strict";
import test from "node:test";
import { calibrateTdee } from "../src/lib/calibration.ts";
import { calendarStats } from "../src/lib/calendar.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { flexibleMealChange, flexibleMeals } from "../src/lib/flexible-meals.ts";
import { classifyMeal, mealIntent, foodTextWithoutIntent, mealReviewCandidates } from "../src/lib/meal-intent.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { nutrition, withNutritionTotals } from "../src/lib/nutrition.ts";

const today = "2026-12-03";
const yesterday = shiftDay(today, -1);
const profile = { ...DEFAULT_PROFILE, age: 27, deficitUpper: 920 };
const row = (kind, id, payload, cursor = 1) => ({ kind, id, payload, revision: 1, cursor });
const meal = (day, slot, kcal, id = day + "-" + slot) => row("food", id, {
  ...withNutritionTotals({ name: "Test food", spec: null, amount: 1, unit: "serving", grams: null, note: "", lookup: "" },
    nutrition(kcal, 45, 50, 15)),
  day, meal: slot, time: 0,
});
const comfort = Array.from({ length: 7 }, (_, i) => {
  const day = shiftDay(yesterday, -i - 1);
  return [meal(day, "lunch", 900), meal(day, "dinner", 950), row("food_day", day, { day })];
}).flat();
const stats = (rows, day = yesterday, settings = profile) => calendarStats(rows, settings, day, day, today).days[0];

test("literal intent outranks food type and training is not a blanket veto", () => {
  const items = [meal(today, "dinner", 1550).payload];
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("今天庆祝一下，这顿算放纵餐"), true), "explicit");
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("不是放纵餐，正常补给"), true), "none");
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("这算不算放纵餐"), true), "choice");
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("两份披萨"), true), "none");
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("打球后两份披萨"), true), "none");
  assert.equal(classifyMeal(comfort, items, today, "dinner", mealIntent("这是放纵餐"), false), "none");
  assert.equal(classifyMeal([...comfort, row("workout", "ball", { day: today, kind: "basketball" })],
    items, today, "dinner", mealIntent("和朋友吃晚餐"), true), "choice");
  assert.equal(foodTextWithoutIntent("这顿记为放纵餐：牛肉拉面一碗"), "牛肉拉面一碗");
  assert.equal(foodTextWithoutIntent("这算不算放纵餐？鸡蛋两个"), "鸡蛋两个");
  assert.equal(foodTextWithoutIntent("Could this be a Flexible Meal? 2 eggs"), "2 eggs");
  assert.equal(foodTextWithoutIntent("After playing basketball, 2 eggs"), "2 eggs");
});

test("a canceled scene suppresses later suggestions while explicit wishes stay available", () => {
  const sig = mealIntent("和朋友吃晚餐");
  const items = [meal(today, "dinner", 1500).payload];
  const logged = [...comfort, meal(yesterday, "dinner", 1400)];
  assert.equal(classifyMeal(logged, items, today, "dinner", sig, true), "choice");
  const [tag] = flexibleMealChange(logged, yesterday, "dinner", true, "", sig.scene);
  const [correction] = flexibleMealChange([...logged, row(tag.kind, tag.id, tag.payload)], yesterday, "dinner", false);
  const rows = [...logged, row(correction.kind, correction.id, correction.payload, 5)];
  assert.equal(flexibleMeals(rows, today).length, 0);
  assert.equal(classifyMeal(rows, items, today, "dinner", sig, true), "none");
  assert.equal(classifyMeal(rows, items, today, "dinner", { ...sig, intent: "flexible" }, true), "explicit");
});

test("late entries and deletions reclassify a previous two-meal day without changing today's status", () => {
  const lunch = meal(yesterday, "lunch", 850);
  const dinner = meal(yesterday, "dinner", 1040);
  assert.equal(stats(comfort).foodCompletion, "unrecorded");
  assert.equal(stats([...comfort, lunch]).foodAssessment.reason, "missing-meal");
  assert.equal(stats([...comfort, lunch, dinner]).foodCompletion, "smart");
  assert.equal(stats([...comfort, lunch, { ...dinner, payload: { ...dinner.payload, day: today } }]).foodCompletion, "review");
  assert.equal(stats([...comfort, meal(today, "lunch", 1900)], today).foodCompletion, "review");
  assert.equal(stats([...comfort, lunch, dinner], yesterday, { ...profile, smartFoodCompletion: false }).foodCompletion, "review");
  assert.equal(stats([...comfort, lunch, dinner, row("food_day", yesterday, { day: yesterday, complete: false })]).foodCompletion, "review");
  assert.equal(stats([...comfort, lunch, dinner, row("food_day", yesterday, { day: yesterday, complete: true })]).foodCompletion, "manual");
  const missingMacro = { ...dinner, payload: { ...dinner.payload, spec: null } };
  assert.equal(stats([...comfort, lunch, missingMacro]).foodAssessment.reason, "missing-nutrition");
});

test("surplus and a flexible tag leave completeness intact and large deficits stay pending", () => {
  const extra = meal(yesterday, "dinner", 3200);
  const [tag] = flexibleMealChange([extra], yesterday, "dinner", true, "", "occasion");
  assert.equal(stats([...comfort, extra, row(tag.kind, tag.id, tag.payload)]).foodCompletion, "smart");
  assert.equal(stats([meal(yesterday, "lunch", 500)]).foodAssessment.reason, "large-deficit");
  assert.equal(stats([meal(yesterday, "lunch", 1000), row("workout", "unknown", { day: yesterday, kind: "cycling", minutes: null })]).foodCompletion, "review");
  const before = calibrateTdee([...comfort, extra], profile, today, 14);
  assert.equal(before.completeFoodDays, 7);
  assert.equal(before.smartFoodDays, 1);
  assert.equal(before.reason, "food-coverage");
});


test("automatic tags use evidence beyond calories and honor an explicit opt-out", () => {
  const candidate = [meal(today, "dinner", 1700).payload];
  const cues = mealIntent("和朋友吃晚餐");
  const policy = { auto: true, threshold: 1500, target: 2200 };
  assert.equal(classifyMeal(comfort, candidate, today, "dinner", cues, true, policy), "automatic");
  assert.equal(classifyMeal(comfort, candidate, today, "dinner", cues, true, { ...policy, threshold: 1800 }), "choice");
  assert.equal(classifyMeal(comfort, candidate, today, "dinner", {}, true, policy), "none");
  assert.equal(classifyMeal([], candidate, today, "dinner", cues, true, policy), "automatic");
  assert.equal(classifyMeal(comfort, candidate, today, "dinner", mealIntent("打球后一起吃晚餐"), true, policy), "none");
  assert.equal(classifyMeal(comfort, candidate, today, "dinner", cues, true, { ...policy, auto: false }), "choice");
  const current = [...comfort, meal(today, "dinner", 1700)];
  const [tag] = flexibleMealChange(current, today, "dinner", true, "", undefined, "automatic");
  const tagged = [...current, row(tag.kind, tag.id, tag.payload)];
  assert.equal(flexibleMeals(tagged, today)[0].source, "automatic");
  const [canceled] = flexibleMealChange(tagged, today, "dinner", false);
  const corrected = [...current, row(canceled.kind, canceled.id, canceled.payload)];
  assert.deepEqual(flexibleMeals(corrected, today), []);
  assert.notEqual(classifyMeal(corrected, candidate, today, "dinner", cues, true, policy), "automatic");
});

test("saved meal scenes carry across additions, while historical suggestions never write tags", () => {
  const starter = meal(yesterday, "dinner", 1060);
  starter.payload.mealScene = "social_meal";
  const extra = meal(yesterday, "dinner", 590, "new-item");
  const policy = { threshold: 1500, target: 2100, auto: true };
  assert.equal(classifyMeal([...comfort, starter], [extra.payload], yesterday, "dinner", {}, true, policy), "automatic");
  const rows = [...comfort, starter, extra, meal(yesterday, "lunch", 1800)];
  const candidates = mealReviewCandidates(rows, today, true, policy);
  assert.deepEqual(candidates, [{ day: yesterday, meal: "lunch", scene: undefined, kcal: 1800 }, { day: yesterday, meal: "dinner", scene: "social_meal", kcal: 1650 }]);
  assert.deepEqual(flexibleMeals(rows, today), []);
});


test("a meal-sized snack can qualify with two earlier snacks and a small workout", () => {
  const history = [meal(shiftDay(today, -2), "snack", 85), meal(shiftDay(today, -1), "snack", 150)];
  const other = [meal(today, "breakfast", 180), meal(today, "lunch", 1100), meal(today, "dinner", 460)];
  const workout = row("workout", "short-session", { day: today, kind: "strength", activeCaloriesOverride: 45 });
  const foods = [240, 380, 470, 190].map((amount, index) => ({
    ...meal(today, "snack", amount).payload, name: "Dish " + index,
  }));
  assert.equal(classifyMeal([...history, ...other, workout], foods, today, "snack", {}, true, { profile }), "automatic");
  assert.equal(classifyMeal([...history, ...other, workout], foods, today, "snack", {}, true, { auto: false, profile }), "choice");
});

test("a surplus alone does not tag an ordinary meal, and recovery uses the actual workout estimate", () => {
  const bigLunch = meal(today, "lunch", 3100);
  const dinner = meal(today, "dinner", 980).payload;
  assert.equal(classifyMeal([...comfort, bigLunch], [dinner], today, "dinner", {}, true, { profile }), "none");
  const bigWorkout = row("workout", "ball", { day: today, kind: "basketball", activeCaloriesOverride: 1050 });
  const largerDinner = meal(today, "dinner", 1260).payload;
  assert.equal(classifyMeal([...comfort, bigWorkout], [largerDinner], today, "dinner",
    { scene: "post_basketball" }, true, { profile }), "none");
});
