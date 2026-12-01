import assert from "node:assert/strict";
import test from "node:test";
import { calendarStats } from "../src/lib/calendar.ts";
import { shiftDay } from "../src/lib/dates.ts";
import { reviewYesterdayFood, wasFoodReviewHandled } from "../src/lib/food-reminder.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";
import { nutrition, withNutritionTotals } from "../src/lib/nutrition.ts";

const today = "2026-12-02";
const yesterday = shiftDay(today, -1);
const profile = { ...DEFAULT_PROFILE, age: 30 };
const item = (day, meal, kcal, options = {}) => ({
  id: `${day}-${meal}`, kind: "food", revision: 1, cursor: 0,
  payload: { ...withNutritionTotals({ name: "Fictional meal", spec: null, amount: 1, unit: "份", grams: null, note: "", lookup: "" },
    nutrition(kcal, 25, 40, 15)), day, meal, time: 0 },
  ...options,
});
const mark = (day, complete = true) => ({ id: day, kind: "food_day", payload: { day, complete }, revision: 1, cursor: 0 });

function history(meals, count = 7) {
  return Array.from({ length: count }, (_, i) => {
    const day = shiftDay(yesterday, -i - 1);
    return [...Object.entries(meals).map(([meal, kcal]) => item(day, meal, kcal)), mark(day)];
  }).flat();
}

test("normal logs and a habitual two-meal pattern do not produce a daily question", () => {
  const normal = history({ breakfast: 450, lunch: 750, dinner: 700 });
  assert.equal(reviewYesterdayFood([...normal, item(yesterday, "breakfast", 500),
    item(yesterday, "lunch", 740), item(yesterday, "dinner", 680)], profile, today), null);
  const twoMeals = history({ breakfast: 800, lunch: 1020 });
  assert.equal(reviewYesterdayFood([...twoMeals, item(yesterday, "breakfast", 790),
    item(yesterday, "lunch", 1000)], profile, today), null);
  assert.equal(reviewYesterdayFood(normal, profile, today), null);
});

test("missing a usual dinner is flagged and a large snack can account for it", () => {
  const normal = history({ breakfast: 500, lunch: 800, dinner: 600 });
  const logged = [item(yesterday, "breakfast", 600), item(yesterday, "lunch", 800)];
  const review = reviewYesterdayFood([...normal, ...logged], profile, today);
  assert.equal(review.reason, "missing-meal");
  assert.equal(review.missedMeal, "dinner");
  assert.equal(review.canConfirm, true);
  assert.equal(reviewYesterdayFood([...normal, ...logged, item(yesterday, "snack", 550)], profile, today), null);
  assert.equal(reviewYesterdayFood([...history({ breakfast: 500, lunch: 800, dinner: 600 }, 4), ...logged],
    { ...profile, age: null }, today), null);
});

test("low intake uses the median of adequately logged days even when burn is unavailable", () => {
  const normal = history({ breakfast: 600, lunch: 750, dinner: 800 });
  const light = [item(yesterday, "breakfast", 300), item(yesterday, "lunch", 430), item(yesterday, "dinner", 400)];
  const review = reviewYesterdayFood([...normal, ...light], { ...profile, age: null }, today);
  assert.equal(review.reason, "low-intake");
  assert.equal(review.deficit, null);
  assert.equal(reviewYesterdayFood([...normal, ...light, mark(yesterday)], profile, today), null);
  assert.equal(calendarStats([...normal, ...light], profile, yesterday, yesterday, today).days[0].foodComplete, false);
});

test("the deficit threshold is strictly above 1,000 kcal and incomplete nutrition cannot be confirmed", () => {
  const [{ expenditure }] = calendarStats([], profile, yesterday, yesterday, today).days;
  const log = (deficit) => item(yesterday, "dinner", expenditure - deficit);
  assert.equal(reviewYesterdayFood([log(1000)], profile, today), null);
  assert.equal(reviewYesterdayFood([log(1001)], profile, today).reason, "large-deficit");
  const existing = log(600);
  const unknown = { ...existing, payload: { ...existing.payload, spec: null } };
  const review = reviewYesterdayFood([unknown], profile, today);
  assert.equal(review.reason, "missing-nutrition");
  assert.equal(review.canConfirm, false);
  assert.equal(reviewYesterdayFood([{ ...log(1100), sample: true }], profile, today), null);
});

test("dismissal survives small edits and reopens after a meaningful meal or intake change", () => {
  const normal = history({ breakfast: 600, lunch: 750, dinner: 800 });
  const first = [item(yesterday, "breakfast", 350), item(yesterday, "lunch", 650)];
  const dismissed = reviewYesterdayFood([...normal, ...first], profile, today).snapshot;
  const revised = (kcal) => reviewYesterdayFood([...normal, item(yesterday, "breakfast", kcal), first[1]], profile, today).snapshot;
  assert.ok(wasFoodReviewHandled(revised(370), dismissed));
  assert.ok(!wasFoodReviewHandled(revised(570), dismissed));
  const snack = reviewYesterdayFood([...normal, ...first, item(yesterday, "snack", 40)], profile, today).snapshot;
  assert.ok(wasFoodReviewHandled(snack, dismissed));
  const meals = reviewYesterdayFood([...normal, ...first, item(yesterday, "snack", 165)], profile, today).snapshot;
  assert.ok(!wasFoodReviewHandled(meals, dismissed));
  assert.ok(!wasFoodReviewHandled({ ...dismissed, day: today }, dismissed));
});
