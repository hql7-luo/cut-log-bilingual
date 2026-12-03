import { CATALOG } from "./catalog.ts";
import { shiftDay, weekStart } from "./dates.ts";
import { DEFAULT_PROFILE, type Change, type Meal, type Profile, type Row, type StrengthMove, type Workout } from "./model.ts";
import { fromSpec, withNutritionTotals } from "./nutrition.ts";

const sampleProfile = (today: string): Profile => ({
  ...DEFAULT_PROFILE, age: 29, height: 175, weight: 75, goalWeight: 70, goalDay: shiftDay(today, 120),
  calories: { rest: 1900, strength: 2050, basketball: 2200, both: 2350 }, protein: 140, fat: 60, sleepGoalMinutes: 450,
});

// Use fictional sessions with enough dates and comparable sets to exercise the charts.
export function sampleStrengthRows(today: string): Row[] {
  const rows: Row[] = [];
  for (let week = 11; week >= 0; week--) {
    for (const pair of [false, true]) {
      const day = shiftDay(today, -week * 7 - (pair ? 3 : 1));
      const press: StrengthMove = {
        exerciseId: "demo-db-press", name: "哑铃卧推", muscle: "chest", mode: "dumbbell", variant: "平板", dumbbells: 2,
        sets: [{ weight: 15, unit: "kg", reps: 10, warmup: true }, {
          weight: week > 7 ? 45 : week > 2 ? 50 : 55, unit: "lb", reps: 6 + (11 - week) % 4,
        }, { weight: week > 4 ? 20 : 22.7, unit: "kg", reps: 8 + week % 3 }],
      };
      const pull: StrengthMove = {
        exerciseId: "demo-lat-pulldown", name: "高位下拉", muscle: "back", mode: "machine", variant: "宽握",
        sets: [{ weight: week > 7 ? 35 : week > 3 ? 40 : 45, unit: "kg", reps: 8 + (11 - week) % 3 },
          { weight: week > 7 ? 35 : 40, unit: "kg", reps: 9 + week % 4 }],
      };
      const lower: StrengthMove = {
        exerciseId: "demo-leg-press", name: "倒蹬机", muscle: "legs", mode: "machine", variant: "45°",
        sets: [{ weight: week > 5 ? 130 : 145, unit: "lb", reps: 8 + week % 4 },
          { weight: week > 6 ? 55 : 60, unit: "kg", reps: 10 + week % 3 }],
      };
      rows.push({ kind: "workout", id: `example-strength-${day}`, revision: 0, cursor: 0, sample: true, payload: {
        kind: "strength", day, time: 0, minutes: pair ? 42 : 48, note: "", exercises: [],
        strengthDetails: pair ? [pull, lower] : [press, pull],
      } });
    }
  }
  return rows;
}

// Pick sample portions from the same food catalog as the logging form.
export function sampleFoodPresets(): Row[] {
  const portions = [
    { id: "oats", name: "燕麦片（干）", amount: 55, unit: "g" },
    { id: "chicken", name: "鸡胸肉（熟）", amount: 150, unit: "g" },
    { id: "rice", name: "白米饭", amount: 150, unit: "g" },
    { id: "banana", name: "香蕉", amount: 1, unit: "根" },
  ];
  const rows: Row[] = [];
  for (const { id, name, amount, unit } of portions) {
    const spec = CATALOG.find((food) => food.name === name);
    if (!spec) continue;
    const { grams } = fromSpec(spec, amount, unit);
    rows.push({ kind: "food_preset", id: `example-preset-${id}`, revision: 0, cursor: 0, sample: true,
      payload: { spec, amount, unit, grams } });
  }
  return rows;
}

// Example rows are visibly marked and stay separate from synced personal records.
export function sampleRows(today: string): Row[] {
  const rows: Row[] = [];
  const add = (row: Change) => rows.push({ ...row, revision: 0, cursor: 0, sample: true });
  const eat = (day: string, meal: Meal, name: string, amount: number, unit: string) => {
    const food = CATALOG.find((spec) => spec.name === name);
    if (food) add({ kind: "food", id: `example-${rows.length}`, payload: { ...fromSpec(food, amount, unit), day, meal, time: rows.length } });
  };
  eat(today, "breakfast", "燕麦片（干）", 55, "g");
  eat(today, "breakfast", "香蕉", 1, "根");
  eat(today, "breakfast", "鸡蛋", 2, "个");
  eat(today, "lunch", "白米饭", 2, "碗");
  eat(today, "lunch", "鸡胸肉（熟）", 180, "g");
  eat(today, "lunch", "熟西兰花", 150, "g");
  eat(today, "snack", "乳清蛋白粉", 1, "勺");
  add({ kind: "meal_combo", id: "example-breakfast-combo", payload: {
    name: "Oats and banana", meal: "breakfast", items: [fromSpec(CATALOG.find(({ name }) => name === "燕麦片（干）")!, 55, "g"),
      fromSpec(CATALOG.find(({ name }) => name === "香蕉")!, 1, "根")],
  } });
  const exampleMealDay = shiftDay(today, -1);
  eat(exampleMealDay, "lunch", "牛肉拉面", 1, "碗");
  const ramen = rows.at(-1);
  if (ramen?.kind === "food") add({ kind: "flexible_meal", id: `${exampleMealDay}-lunch`, payload: {
    day: exampleMealDay, meal: "lunch", foodIds: [ramen.id], note: "",
  } });
  eat(shiftDay(today, -1), "breakfast", "鸡蛋", 2, "个");
  eat(shiftDay(today, -2), "dinner", "炒牛肉", 1, "份");

  const back: Workout["exercises"] = [
    { name: "高位下拉", muscle: "back", weight: 100, unit: "lb", sets: 4, reps: 10 },
    { name: "坐姿划船", muscle: "back", weight: 95, unit: "lb", sets: 3, reps: 12 },
    { name: "弯举", muscle: "arms", weight: 25, unit: "lb", sets: 3, reps: 10 },
  ];
  const monday = weekStart(today);
  const lift = (day: string, exercises: Workout["exercises"], minutes: number) =>
    add({ kind: "workout", id: `example-${rows.length}`, payload: { day, kind: "strength", exercises, minutes, note: "", time: rows.length } });
  lift(today, back, 47);
  lift(shiftDay(today, -5), back.map((move) => ({ ...move, weight: move.weight - 5 })), 43);
  if (today > monday) lift(monday, [
    { name: "倒蹬机", muscle: "legs", weight: 180, unit: "lb", sets: 4, reps: 10 },
    { name: "腿弯举", muscle: "legs", weight: 70, unit: "lb", sets: 3, reps: 12 },
  ], 42);
  if (today >= shiftDay(monday, 2)) add({ kind: "workout", id: "example-basketball", payload: {
    day: shiftDay(monday, 2), kind: "basketball", exercises: [], minutes: 65, note: "", time: 0,
  } });

  // Prior-week cardio and meals are fictional examples for the longer analytics views.
  for (let week = 1; week <= 10; week++) {
    for (const [offset, kind, minutes] of [[2, "basketball", 46 + week * 2], [4, "cycling", 22 + week]] as const) {
      const day = shiftDay(monday, offset - 7 * week);
      add({ kind: "workout", id: `example-activity-${day}`, payload: { day, kind, minutes, exercises: [], note: "", time: 0 } });
    }
  }
  add({ kind: "workout_preset", id: "example-shoulder-plan", payload: {
    name: "Shoulder session", kind: "strength", minutes: null, note: "", exercises: [], muscles: ["shoulders"],
    strengthDetails: [{ exerciseId: "demo-shoulder-press", name: "肩推", muscle: "shoulders", mode: "dumbbell",
      variant: "", dumbbells: 2, sets: [{ weight: 20, unit: "lb", reps: 10 }, { weight: 20, unit: "lb", reps: 10 }] }],
  } });
  add({ kind: "health_event", id: "example-weekend-trip", payload: {
    category: "travel", start: shiftDay(today, -2), end: shiftDay(today, -1), title: "Weekend trip", note: "Example event",
  } });
  const profile = sampleProfile(today);
  add({ kind: "profile", id: "personal", payload: profile });
  for (const back of [3, 4, 6, 8, 10, 13, 17, 19, 23, 27, 32, 34, 40, 42, 47, 49, 53, 57, 61, 64, 69, 75, 81, 85]) {
    const day = shiftDay(today, -back);
    eat(day, "breakfast", "燕麦片（干）", 80, "g");
    eat(day, "breakfast", "鸡蛋", 3, "个");
    eat(day, "lunch", "白米饭", 2, "碗");
    eat(day, "lunch", "鸡胸肉（熟）", 130 + back % 3 * 25, "g");
    eat(day, "dinner", "炒牛肉", 1, "份");
    eat(day, "snack", "乳清蛋白粉", 1, "勺");
    add({ kind: "food_day", id: day, payload: { day } });
  }

  for (let week = 6; week <= 12; week++) {
    const day = shiftDay(today, -week * 7);
    add({ kind: "weight", id: day, payload: { day, kg: 76.5 + (week - 5) * .21 } });
  }
  const weights = [76.6, 76.5, 76.7, 76.3, 76.2, 76.3, 76.15, 76.2, 76.05, 75.95, 75.8, 75.85, 75.7, 75.8, 75.5, 75.4, 75.3, 75.35, 75];
  for (let i = 0; i < weights.length; i++) {
    const day = shiftDay(today, (i - weights.length + 1) * 2);
    add({ kind: "weight", id: day, payload: { day, kg: weights[i] } });
  }
  return [...rows, ...sampleStrengthRows(today), ...sampleFoodPresets()];
}

// Use a separate, entirely fictional set of complete days to demonstrate the calibration.
export function sampleCalibrationRows(today: string): Row[] {
  const rows = sampleRows(today).filter(({ kind }) => kind === "weight" || kind === "workout");
  const food = CATALOG.find(({ name }) => name === "鸡胸肉（熟）")!;
  for (let offset = 1; offset <= 30; offset++) {
    const day = shiftDay(today, -offset);
    const kcal = 1950 + (offset % 5) * 55;
    const entry = withNutritionTotals({ ...fromSpec(food, 1, "份"), name: "Example daily meals", grams: null },
      { kcal, protein: 142, fat: 65, carbs: (kcal - 142 * 4 - 65 * 9) / 4 });
    rows.push(
      { kind: "food", id: `calibration-food-${day}`, revision: 0, cursor: 0, sample: true,
        payload: { ...entry, day, meal: "lunch", time: 0 } },
      { kind: "food_day", id: day, revision: 0, cursor: 0, sample: true, payload: { day, complete: true } },
    );
  }
  return rows;
}
