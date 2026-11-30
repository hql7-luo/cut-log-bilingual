import assert from "node:assert/strict";
import test from "node:test";
import { recordsOf } from "../src/lib/model.ts";
import { initialSnapshot, visibleRows } from "../src/lib/persistence.ts";
import { trendReview } from "../src/lib/trends.ts";

test("the English demo has a review and realistic favorite portions", () => {
  const day = "2026-11-29";
  const example = visibleRows(initialSnapshot("guest", day));
  const profile = recordsOf(example, "profile")[0].payload;
  const review = trendReview(recordsOf(example, "weight").map(({ payload }) => payload), day, profile);
  assert.ok(review?.day && review.rate !== null && review.next > day);
  const favorites = recordsOf(example, "food_preset");
  assert.equal(favorites.length, 4);
  assert.ok(favorites.every(({ sample, payload }) => sample && payload.grams > 0 && payload.spec.base.kcal > 0));
  assert.deepEqual(visibleRows(initialSnapshot("signed-in-account", day)), []);
});
