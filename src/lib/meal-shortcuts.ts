import { shiftDay } from "./dates.ts";
import { MEALS, type FoodDraft, type FoodLog, type LogRow, type Meal, type MealCombination } from "./model.ts";
import { foodTotals, normalize } from "./nutrition.ts";

// Keep portions and their nutrition references, dropping meal/date metadata.
export function draftMealItem({ name, spec, amount, unit, grams, estimatedPortion, photoRange, note, lookup }: FoodDraft): FoodDraft {
  return { name, spec, amount, unit, grams, estimatedPortion, photoRange, note, lookup };
}

export function validMealCombination(value: MealCombination) {
  return value.name.trim().length >= 1 && value.name.trim().length <= 60 && MEALS.includes(value.meal)
    && value.items.length >= 1 && value.items.length <= 16 && value.items.every((item) => Boolean(foodTotals(item)))
    && new TextEncoder().encode(JSON.stringify(value)).length <= 22_000;
}

// Recommend repeat meals based on distinct dates, using the most recent observed portions.
export function recurringMeals(rows: LogRow<"food">[], today: string) {
  const personal = rows.some(({ sample }) => !sample);
  const groups = new Map<string, { day: string; meal: Meal; items: FoodLog[] }>();
  for (const { payload, sample } of rows) {
    if ((personal && sample) || payload.day < shiftDay(today, -30) || payload.day >= today) continue;
    const key = `${payload.day}:${payload.meal}`;
    const group = groups.get(key) ?? { day: payload.day, meal: payload.meal, items: [] };
    group.items.push(payload);
    groups.set(key, group);
  }
  const combos = new Map<string, { day: string; meal: Meal; items: FoodDraft[]; count: number }>();
  for (const { day, meal, items } of [...groups.values()].sort((a, b) => b.day.localeCompare(a.day))) {
    if (items.length < 2 || items.length > 16 || items.some((item) => !foodTotals(item))) continue;
    const fingerprint = JSON.stringify([meal, ...items.map((item) => normalize(item.spec?.name ?? item.name)).sort()]);
    const match = combos.get(fingerprint) ?? { day, meal, items: items.sort((a, b) => a.time - b.time).map(draftMealItem), count: 0 };
    match.count++;
    combos.set(fingerprint, match);
  }
  return [...combos.values()].filter(({ count }) => count > 1).sort((a, b) => b.count - a.count || b.day.localeCompare(a.day)).slice(0, 4);
}
