import assert from "node:assert/strict";
import test from "node:test";
import { parseLocal } from "../src/lib/parse-food.ts";
import { foodTotals } from "../src/lib/nutrition.ts";

test("offline parsing recognizes adjacent measured foods without breaking multi-word names", () => {
  for (const input of ["鸡胸肉180g 西兰花150g", "180g cooked chicken breast 150g broccoli", "鸡胸肉 180 g\n西兰花150g",
    "鸡胸肉180g，西兰花150g", "鸡胸肉180g, broccoli 150 g"]) {
    assert.deepEqual(parseLocal(input).map(({ name, grams }) => [name, grams]), [["鸡胸肉（熟）", 180], ["熟西兰花", 150]], input);
  }
  assert.deepEqual(parseLocal("1 apple 2 eggs").map(({ grams }) => grams), [182, 100]);
  assert.equal(parseLocal("1 chicken breast 2 eggs")[0].name, "鸡胸肉（熟）");
});

test("preparation, dry servings and bilingual mass units stay explicit", () => {
  const dishes = parseLocal("鸡胸肉180g（生重） 虾1磅 包菜3盎司 方便面1包");
  assert.deepEqual(dishes.map(({ spec }) => spec?.fdcId), [171077, 171971, 169976, 171177]);
  assert.deepEqual(dishes.map(({ unit }) => unit), ["g", "lb", "oz", "袋"]);
  assert.equal(dishes[1].grams, 453.59237);
  assert.equal(dishes[3].estimatedPortion, true);
  assert.equal(foodTotals(parseLocal("方便面150g熟重")[0]), null);
  assert.equal(parseLocal("raw shrimp 130 g")[0].spec?.fdcId, 175179);
});

test("unrecognized food and an unsupported household unit need manual confirmation", () => {
  const drafts = parseLocal("鸡胸肉180g 蓝莓酸奶150g");
  assert.equal(drafts.length, 2);
  assert.equal(drafts[1].spec, null);
  assert.equal(foodTotals(drafts[1]), null);
  assert.equal(foodTotals(parseLocal("三只虾")[0]), null);
  assert.equal(parseLocal("2 scoops whey protein")[0].unit, "勺");
});
