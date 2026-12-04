import { shiftDay } from "./dates.ts";
import { foodHistory, FOOD_HISTORY_DAYS, median } from "./food-completeness.ts";
import { recordsOf, type Change, type FoodDraft, type FlexibleMealScene, type Meal, type Row } from "./model.ts";
import { foodTotals } from "./nutrition.ts";

export type MealIntent = "flexible" | "regular" | "uncertain";
export type MealIntentDecision = { intent?: MealIntent; scene?: FlexibleMealScene };

// Keep intent cues separate from the ingredients and quantities sent to the food parser.
const flexibleLabel = /放[纵縱]餐|作弊餐|cheat meal|flexible meal/i;
const regularLabel = /(?:不(?:是|算|要(?:记为|标为)?|用(?:记为|标为)?|标记为)|取消|别(?:标记|记为)?)[^，。,.]{0,5}(?:放[纵縱]餐|作弊餐)|not (?:a |my )?(?:cheat|flexible) meal|(?:do not|don't) (?:tag|mark) .*?(?:cheat|flexible) meal/i;
const unsure = /算不算|要不要|是不是|能不能算|可能|也许|maybe|might|is this|should i|could this|[?？]/i;

export function mealIntent(text: string): MealIntentDecision {
  const scene = /打球后|篮球(?:结束|后)|after (?:playing )?basketball|post[- ]basketball/i.test(text) ? "post_basketball" :
    /力量训练后|练完(?:胸|背|腿|肩|力量)|练后|训练后|after (?:my )?(?:strength |weight )?(?:training|workout)|post[- ]workout/i.test(text) ? "post_strength" :
    /生日|庆祝|纪念日|聚会|节日|birthday|celebrat|anniversary|holiday/i.test(text) ? "occasion" :
    /聚餐|约饭|和朋友(?:吃|出去)|外出用餐|dinner out|eating out|with friends/i.test(text) ? "social_meal" :
    /计划吃点喜欢的|犒劳|享受一顿|特别想吃|treat myself|planned treat/i.test(text) ? "planned_treat" : undefined;
  const intent = !flexibleLabel.test(text) ? undefined : unsure.test(text) ? "uncertain" : regularLabel.test(text) ? "regular" : "flexible";
  return { intent, scene };
}

export function foodTextWithoutIntent(text: string) {
  // Strip intent phrases, including questions, so the parser sees only actual foods.
  const chinese = /(?:把|就)?(?:这顿饭|这顿|这一餐|这餐|这)?(?:算不算|是不是|要不要算|能不能算|算作|算|记作|记为|标记为|标记成|是|不算|不是)?(?:放[纵縱]餐|作弊餐)(?:吧|哈|吗)?\s*[:：?？。]?/gi;
  const english = /\b(?:(?:this (?:is|was)|(?:mark|log) (?:this|it) as|(?:could|can|would) this (?:be|count as)|is this|not)\s+(?:a |my )?)?(?:flexible meal|cheat meal)\s*[:?.!]?/gi;
  return text.replace(chinese, " ").replace(english, " ")
    .replace(/(?:^|[，,。;；])\s*(?:打球后|篮球后|练后|训练后|练完(?:胸|背|腿|肩)|after (?:playing )?basketball|after (?:my )?(?:strength |weight )?(?:training|workout))\s*(?:[：:,，。;；]|$)/gi, " ")
    .replace(/^[\s,，。;；?？]+|[\s,，。;；?？]+$/g, "");
}

type FlexiblePolicy = { auto?: boolean; threshold?: number | null; target?: number | null };

export function flexibleThresholdReference(rows: Row[], day: string) {
  const history = foodHistory(rows, shiftDay(day, -FOOD_HISTORY_DAYS), shiftDay(day, -1));
  const meals = [...history.values()].flatMap((log) => log.uncomputed ? [] : Object.values(log.meals).filter((kcal) => kcal >= 150));
  return meals.length < 4 ? 900 : Math.max(700, Math.ceil(median(meals) * 1.45 / 50) * 50);
}

// Carry an observed scene across additions to that meal slot, never across dates or meals.
export function recordedMealScene(rows: Row[], day: string, meal: Meal) {
  return recordsOf(rows, "food").filter(({ payload }) => payload.day === day && payload.meal === meal && payload.mealScene)
    .sort((a, b) => b.cursor - a.cursor)[0]?.payload.mealScene;
}

export function classifyMeal(rows: Row[], foods: FoodDraft[], day: string, meal: Meal, cues: MealIntentDecision, enabled: boolean, policy: FlexiblePolicy = {}) {
  const scene = cues.scene ?? recordedMealScene(rows, day, meal);
  if (!enabled || cues.intent === "regular") return "none";
  if (cues.intent === "flexible") return "explicit";
  if (scene === "post_strength" || scene === "post_basketball" || (!scene && cues.intent !== "uncertain")) return "none";
  const since = shiftDay(day, -FOOD_HISTORY_DAYS);
  const training = recordsOf(rows, "workout").some(({ payload }) =>
    payload.day === day && (payload.kind === "strength" || payload.kind === "basketball"));
  if (training) return "none";
  const history = recordsOf(rows, "flexible_meal").filter(({ payload }) => scene !== undefined && payload.day <= day && payload.scene === scene);
  const latest = [...history].sort((a, b) => b.cursor - a.cursor || b.payload.day.localeCompare(a.payload.day))[0]?.payload;
  if (latest?.marked === false) return "none";
  const totals = foods.map(foodTotals);
  if (!totals.length || totals.some((value) => value === null)) return "none";
  if (cues.intent === "uncertain") return "choice";
  const dates = foodHistory(rows, since, shiftDay(day, -1), meal);
  const usual = [...dates.values()].filter((log) => !log.uncomputed && log.kcal >= 100).map((log) => log.kcal);
  if (usual.length < 4) return "none";
  const baseline = median(usual);
  const size = totals.reduce((sum, value) => sum + (value?.total.kcal ?? 0), 0);
  const dayEntry = foodHistory(rows, day, day, meal).get(day);
  if (dayEntry?.uncomputed) return "none";
  const candidate = size + (dayEntry?.kcal ?? 0);
  const notable = candidate >= baseline * 1.3 && candidate - baseline >= 150;
  if (!notable) return "none";
  const threshold = policy.threshold ?? Math.max(700, Math.ceil(baseline * 1.45 / 50) * 50);
  const alreadyHandled = recordsOf(rows, "flexible_meal").some(({ id }) => id === day + "-" + meal);
  if (alreadyHandled) return "none";
  const targetFloor = policy.target && policy.target > 0 ? policy.target * .45 : 0;
  return policy.auto && candidate >= Math.max(threshold, targetFloor) ? "automatic" : "choice";
}

// A correction can be backed up and synced without becoming an active tag or another food.
export function recordMealPreference(rows: Row[], day: string, meal: Meal, scene: FlexibleMealScene): Change<"flexible_meal">[] {
  const id = day + "-" + meal;
  const prior = recordsOf(rows, "flexible_meal").find((entry) => entry.id === id);
  if (prior && prior.payload.marked !== false) return [];
  const foods = recordsOf(rows, "food").filter(({ payload }) => payload.day === day && payload.meal === meal);
  if (!foods.length) return [];
  if (prior?.payload.scene === scene) return [];
  return [{ kind: "flexible_meal", id, payload: { day, meal, scene, marked: false, foodIds: foods.map(({ id }) => id).sort(), note: "" },
    sample: foods.every(({ sample }) => sample) }];
}


// Review existing records without adding tags. Older entries may contain an explicit scene in an existing note.
export function mealReviewCandidates(rows: Row[], through: string, enabled: boolean, policy: FlexiblePolicy) {
  if (!enabled) return [];
  const since = shiftDay(through, -29);
  const bySlot = new Map<string, ReturnType<typeof recordsOf<"food">>>();
  for (const entry of recordsOf(rows, "food")) {
    const { day, meal } = entry.payload;
    if (day < since || day > through) continue;
    const id = day + "-" + meal;
    const group = bySlot.get(id) ?? [];
    group.push(entry);
    bySlot.set(id, group);
  }
  const tags = new Set(recordsOf(rows, "flexible_meal").map(({ id }) => id));
  return [...bySlot].sort(([a], [b]) => b.localeCompare(a)).flatMap(([id, foods]) => {
    if (tags.has(id)) return [];
    const { day, meal } = foods[0].payload;
    const recorded = recordedMealScene(foods, day, meal);
    const notes = foods.map(({ payload }) => mealIntent(payload.note ?? ""));
    if (notes.some(({ intent, scene }) => intent === "regular" || scene === "post_strength" || scene === "post_basketball")) return [];
    const scene = recorded ?? notes.find((entry) => entry.scene)?.scene;
    if (!scene) return [];
    const total = foodHistory(foods, day, day, meal).get(day);
    if (!total || total.uncomputed) return [];
    const target = recordsOf(rows, "food_day").find(({ id }) => id === day)?.payload.target?.kcal ?? policy.target;
    const draft = foods.map(({ payload }) => payload);
    const decision = classifyMeal(rows.filter((row) => !foods.some(({ id }) => row.kind === "food" && row.id === id)),
      draft, day, meal, { scene }, true, { ...policy, target, auto: true });
    return decision === "automatic" ? [{ day, meal, scene, kcal: Math.round(total.kcal) }] : [];
  }).slice(0, 4);
}
