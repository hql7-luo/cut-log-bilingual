import { calendarStats } from "./calendar.ts";
import type { StepIndex } from "./steps.ts";
import { shiftDay } from "./dates.ts";
import { foodHistory, FOOD_HISTORY_DAYS, median } from "./food-completeness.ts";
import { recordsOf, type Change, type FoodDraft, type FlexibleMealScene, type Meal, type Profile, type Row } from "./model.ts";
import { foodTotals, normalize } from "./nutrition.ts";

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

export type FlexiblePolicy = {
  auto?: boolean; threshold?: number | null; target?: number | null;
  profile?: Profile; steps?: StepIndex; today?: string;
};

const typicalShare: Record<Meal, number> = { breakfast: .25, lunch: .33, dinner: .37, snack: .15 };

export function flexibleThresholdReference(rows: Row[], day: string) {
  const history = foodHistory(rows, shiftDay(day, -FOOD_HISTORY_DAYS), shiftDay(day, -1));
  const meals = [...history.values()].flatMap((log) => log.uncomputed ? [] : Object.values(log.meals).filter((kcal) => kcal >= 150));
  return meals.length ? Math.round(median(meals) * 1.5 / 50) * 50 : 900;
}

// Carry an observed scene across additions to that meal slot, never across dates or meals.
export function recordedMealScene(rows: Row[], day: string, meal: Meal) {
  return recordsOf(rows, "food").filter(({ payload }) => payload.day === day && payload.meal === meal && payload.mealScene)
    .sort((a, b) => b.cursor - a.cursor)[0]?.payload.mealScene;
}

// Use recorded portions and composition without treating any particular food as a flexible meal.
function mealShape(foods: FoodDraft[]) {
  const portions = foods.flatMap((food) => {
    const total = foodTotals(food)?.total;
    return total ? [{ food, total }] : [];
  });
  if (!portions.length || portions.length !== foods.length) return null;
  const kcal = portions.reduce((sum, { total }) => sum + total.kcal, 0);
  const dishes = new Set(portions.filter(({ total }) => total.kcal >= 75).map(({ food }) => normalize(food.name ?? "")));
  const fat = portions.reduce((sum, { total }) => sum + total.fat, 0) * 9 / Math.max(kcal, 1);
  return { kcal, dishes: dishes.size, fat };
}

// Compute meal-level and day-level evidence from the same logged food and energy calculator as the calendar.
export function classifyMeal(rows: Row[], foods: FoodDraft[], day: string, meal: Meal, cues: MealIntentDecision, enabled: boolean, policy: FlexiblePolicy = {}) {
  if (!enabled || cues.intent === "regular") return "none";
  if (cues.intent === "flexible") return "explicit";
  const tags = recordsOf(rows, "flexible_meal");
  if (tags.some(({ id }) => id === day + "-" + meal)) return "none";

  const scene = cues.scene ?? recordedMealScene(rows, day, meal);
  const start = shiftDay(day, -FOOD_HISTORY_DAYS);
  const foodRows = recordsOf(rows, "food");
  const groups = new Map<string, FoodDraft[]>();
  for (const { payload } of foodRows) {
    if (payload.day < start || payload.day > day || payload.meal !== meal) continue;
    const group = groups.get(payload.day) ?? [];
    group.push(payload);
    groups.set(payload.day, group);
  }
  const current = mealShape([...(groups.get(day) ?? []), ...foods]);
  if (!current || current.kcal <= 0) return "none";
  if (cues.intent === "uncertain") return "choice";

  const today = policy.today ?? day;
  const [energy] = policy.profile ? calendarStats(rows, policy.profile, day, day, today, undefined, policy.steps).days : [];
  const target = energy?.target ?? policy.target;
  const workouts = recordsOf(rows, "workout").some(({ payload }) => payload.day === day);
  const training = energy?.energy?.training ?? 0;
  const afterSport = scene === "post_strength" || scene === "post_basketball";
  const occasion = scene === "occasion" || scene === "social_meal" || scene === "planned_treat";
  const accepted = new Set(tags.filter(({ payload }) => payload.marked !== false).map(({ id }) => id));
  const usual = [...groups].flatMap(([date, entries]) => {
    if (date === day || accepted.has(date + "-" + meal)) return [];
    const shape = mealShape(entries);
    return shape && shape.kcal >= 50 ? [shape] : [];
  });
  const defaultMeal = Math.max(meal === "snack" ? 220 : 400,
    (target ?? 2000) * typicalShare[meal] - Math.min(420, training * .20));
  const baseline = usual.length ? (median(usual.map(({ kcal }) => kcal)) * usual.length + defaultMeal * 2) /
    (usual.length + 2) : defaultMeal;
  const allowance = Math.min(450, training * (afterSport ? .40 : .25)) + (afterSport ? 140 : workouts && !training ? 90 : 0);
  const reference = baseline + allowance;
  const difference = current.kcal - reference;
  if (current.kcal < reference * 1.25 || difference < (meal === "snack" ? 160 : 230)) return "none";

  const pronounced = current.kcal >= reference * 1.55 && difference >= 300;
  const exceptional = current.kcal >= reference * 2 && difference >= 550;
  const extraDishes = current.dishes >= Math.max(3, (usual.length ? median(usual.map(({ dishes }) => dishes)) : 1) + 2);
  const rich = current.fat >= .44 && (!usual.length || current.fat >= median(usual.map(({ fat }) => fat)) + .10);
  const daily = foodHistory(rows, day, day).get(day);
  const addedKcal = foods.reduce((total, item) => total + (foodTotals(item)?.total.kcal ?? 0), 0);
  const intake = (daily?.kcal ?? 0) + addedKcal;
  const completeNutrition = !daily?.uncomputed;
  const aboveTarget = completeNutrition && target != null && intake - target >= Math.max(200, target * .12);
  const burn = energy?.expenditure;
  const surplus = completeNutrition && energy?.energy?.unestimatedWorkouts === 0 && burn != null &&
    intake - burn >= Math.max(100, burn * .055);
  const largeShare = completeNutrition && intake - current.kcal >= 200 && current.kcal / intake >= .55;
  const thresholdEvidence = policy.threshold != null && current.kcal >= policy.threshold;

  // Similar manual decisions contribute a small, bounded signal. Auto labels never train themselves.
  const votes = tags.flatMap(({ payload }) => {
    if (payload.day < start || payload.day >= day || payload.meal !== meal ||
      (payload.source === "automatic" && payload.marked !== false)) return [];
    const example = mealShape(groups.get(payload.day) ?? []);
    if (!example || Math.min(example.kcal, current.kcal) / Math.max(example.kcal, current.kcal) < .75) return [];
    const similar = scene && scene === payload.scene ||
      Math.abs(example.dishes - current.dishes) <= 1 && Math.abs(example.fat - current.fat) <= .15;
    return similar ? [payload.marked === false ? -1 : 1] : [];
  });
  const feedback = Math.sign(votes.reduce((sum, vote) => sum + vote, 0));
  const evidence = extraDishes || rich || occasion || aboveTarget || surplus || largeShare || feedback > 0;
  const score = 1 + Number(pronounced) + Number(exceptional) + Number(extraDishes || rich) +
    Number(occasion) + Number(aboveTarget || surplus) + Number(largeShare) + Number(thresholdEvidence) + feedback;
  const recoveryCaution = afterSport && !surplus && !occasion ? 1 : 0;
  if (policy.auto !== false && evidence && score >= 4 + recoveryCaution) return "automatic";
  return evidence && score >= 3 && !afterSport ? "choice" : "none";
}

// A correction can be backed up and synced without becoming an active tag or another food.
export function recordMealPreference(rows: Row[], day: string, meal: Meal, scene?: FlexibleMealScene): Change<"flexible_meal">[] {
  const id = day + "-" + meal;
  const prior = recordsOf(rows, "flexible_meal").find((entry) => entry.id === id);
  if (prior && prior.payload.marked !== false) return [];
  const foods = recordsOf(rows, "food").filter(({ payload }) => payload.day === day && payload.meal === meal);
  if (!foods.length) return [];
  if (prior && prior.payload.scene === scene) return [];
  return [{ kind: "flexible_meal", id, payload: { day, meal, ...(scene ? { scene } : {}), marked: false, foodIds: foods.map(({ id }) => id).sort(), note: "" },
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
    if (notes.some(({ intent }) => intent === "regular")) return [];
    const scene = recorded ?? notes.find((entry) => entry.scene)?.scene;
    const total = foodHistory(foods, day, day, meal).get(day);
    if (!total || total.uncomputed) return [];
    const target = recordsOf(rows, "food_day").find(({ id }) => id === day)?.payload.target?.kcal ?? policy.target;
    const draft = foods.map(({ payload }) => payload);
    const decision = classifyMeal(rows.filter((row) => !foods.some(({ id }) => row.kind === "food" && row.id === id)),
      draft, day, meal, { scene }, true, { ...policy, target, today: through, auto: true });
    return decision === "automatic" ? [{ day, meal, scene, kcal: Math.round(total.kcal) }] : [];
  }).slice(0, 4);
}
