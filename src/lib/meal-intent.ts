import { analyticsRows } from "./analytics.ts";
import { calendarStats } from "./calendar.ts";
import type { StepIndex } from "./steps.ts";
import { shiftDay } from "./dates.ts";
import { foodHistory, FOOD_HISTORY_DAYS, median } from "./food-completeness.ts";
import { MEALS, recordsOf, rowKey, type Change, type FoodDraft, type FlexibleMealEvidence, type FlexibleMealScene, type Meal, type Profile, type Row } from "./model.ts";
import { foodTotals, normalize, nutritionEvidence } from "./nutrition.ts";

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
  const uncertainty = portions.map(({ food, total }) => ({ kcal: total.kcal, ...nutritionEvidence(food) }));
  const lowOffset = uncertainty.reduce((sum, item) => sum + Math.min(0, (item.kcalRange?.low ?? item.kcal) - item.kcal), 0);
  const uncertainKcal = uncertainty.reduce((sum, item) => sum + (item.uncertain ? item.kcal : 0), 0);
  const dishes = new Set(portions.filter(({ total }) => total.kcal >= 75).map(({ food }) => normalize(food.name ?? "")));
  const fat = portions.reduce((sum, { total }) => sum + total.fat, 0) * 9 / Math.max(kcal, 1);
  return { kcal, dishes: dishes.size, fat, lowOffset, uncertainKcal };
}

// Compute meal-level and day-level evidence from the same logged food and energy calculator as the calendar.
export function classifyMeal(rows: Row[], foods: FoodDraft[], day: string, meal: Meal, cues: MealIntentDecision, enabled: boolean, policy: FlexiblePolicy = {}) {
  if (!enabled || cues.intent === "regular") return "none";
  if (cues.intent === "flexible") return "explicit";
  if (recordsOf(rows, "flexible_meal").some(({ id }) => id === day + "-" + meal)) return "none";
  return assessMeal(rows, foods, day, meal, cues, policy).decision;
}

type MealAssessment = { decision: "none" | "choice" | "automatic"; evidence?: FlexibleMealEvidence };

function assessMeal(rows: Row[], foods: FoodDraft[], day: string, meal: Meal, cues: MealIntentDecision,
  policy: FlexiblePolicy, retain = false): MealAssessment {
  const tags = recordsOf(rows, "flexible_meal");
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
  if (!current || current.kcal <= 0) return { decision: "none" };
  if (cues.intent === "uncertain") return { decision: "choice" };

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
  // A previously suggested meal has a small dead band at both qualification boundaries.
  if (current.kcal < reference * (retain ? 1.20 : 1.25) || difference < (meal === "snack" ? 160 : 230) - (retain ? 50 : 0)) {
    return { decision: "none" };
  }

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
  const intakeLow = intake + (energy?.kcalLowOffset ?? 0) +
    foods.reduce((sum, item) => sum + Math.min(0, (nutritionEvidence(item).kcalRange?.low ?? foodTotals(item)?.total.kcal ?? 0) - (foodTotals(item)?.total.kcal ?? 0)), 0);
  const surplus = completeNutrition && energy?.energy?.unestimatedWorkouts === 0 && burn != null &&
    intakeLow - burn >= Math.max(100, burn * .055);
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
  const exerciseCouldExplainExtra = training >= difference && burn != null && intake < burn &&
    target != null && intake <= target;
  const recoveryCaution = (afterSport || exerciseCouldExplainExtra) && !surplus && !occasion ? 1 : 0;
  const signals = [
    [pronounced, "large_portion"], [extraDishes, "more_dishes"], [rich, "composition"],
    [occasion, "occasion"], [aboveTarget, "above_target"], [surplus, "surplus"], [largeShare, "large_daily_share"],
    [current.uncertainKcal > 0, "estimated_nutrition"], [thresholdEvidence, "personal_reference"], [feedback > 0, "similar_confirmed"], [afterSport, "post_workout"],
  ].flatMap(([present, label]) => present ? [String(label)] : []);
  const details = { mealKcal: Math.round(current.kcal), usualKcal: Math.round(baseline), exerciseAllowanceKcal: Math.round(allowance),
    intakeKcal: Math.round(intake), targetKcal: target == null ? null : Math.round(target),
    balanceKcal: completeNutrition && energy?.energy?.unestimatedWorkouts === 0 && burn != null ? Math.round(intake - burn) : null, signals };
  const rangeStraddles = current.lowOffset < 0 && (current.kcal + current.lowOffset < reference * 1.25 ||
    difference + current.lowOffset < (meal === "snack" ? 160 : 230));
  const rangeCaution = rangeStraddles && !occasion && feedback <= 0 ? 1 : 0;
  if (policy.auto !== false && evidence && score >= (retain ? 3 : 4) + recoveryCaution + rangeCaution) return { decision: "automatic", evidence: details };
  return { decision: evidence && score >= 3 && !afterSport ? "choice" : "none", evidence: details };
}


// Only changed days are reassessed. Explicit tags and dismissals are authoritative.
export function reconcileFlexibleMeals(rows: Row[], dates: Iterable<string>, today: string, profile: Profile, steps?: StepIndex) {
  if (profile.smartFlexibleMeals === false || profile.flexibleAuto === false) return [];
  const tags = new Map(recordsOf(rows, "flexible_meal").map((row) => [row.id, row]));
  const foods = recordsOf(rows, "food");
  return [...new Set(dates)].filter((day) => day <= today).flatMap((day) => MEALS.flatMap((meal): Change<"flexible_meal">[] => {
    const id = day + "-" + meal;
    const prior = tags.get(id);
    if (prior && (prior.payload.marked === false || prior.payload.source !== "automatic")) return [];
    const group = foods.filter(({ payload }) => payload.day === day && payload.meal === meal);
    const scene = recordedMealScene(group, day, meal) ?? prior?.payload.scene;
    const decision = group.length ? assessMeal(rows, [], day, meal, { scene }, { profile, steps, today, threshold: profile.flexibleThresholdKcal }, Boolean(prior)) : null;
    if (decision?.decision !== "automatic" || !decision.evidence) return prior ? [{ kind: "flexible_meal", id, payload: null }] : [];
    const payload = { day, meal, note: prior?.payload.note ?? "", source: "automatic" as const,
      foodIds: group.map(({ id }) => id).sort(), ...(scene ? { scene } : {}), evidence: decision.evidence };
    const previousEvidence = prior?.payload.evidence;
    if (previousEvidence && Object.entries(payload.evidence).every(([key, value]) =>
      JSON.stringify(previousEvidence[key as keyof FlexibleMealEvidence]) === JSON.stringify(value)) &&
      JSON.stringify(prior?.payload.foodIds) === JSON.stringify(payload.foodIds) && prior?.payload.scene === scene) return [];
    return [{ kind: "flexible_meal", id, payload, sample: group.every(({ sample }) => sample) }];
  }));
}

export function withFlexibleReconciliation(rows: Row[], changes: Change[], today: string, profile: Profile, steps?: StepIndex) {
  const indexed = new Map(rows.map((row) => [rowKey(row), row]));
  const days = new Set<string>();
  for (const change of changes) {
    const key = rowKey(change);
    const old = indexed.get(key);
    if (change.kind === "food" || change.kind === "workout") {
      if (old?.payload && "day" in old.payload) days.add(old.payload.day);
      if (change.payload && "day" in change.payload) days.add(change.payload.day);
    }
    indexed.set(key, { ...change, revision: old?.revision ?? 0, cursor: Number.MAX_SAFE_INTEGER });
  }
  if (!days.size) return changes;
  const explicit = new Set(changes.filter(({ kind }) => kind === "flexible_meal").map(rowKey));
  return [...changes, ...reconcileFlexibleMeals(analyticsRows([...indexed.values()]), days, today, profile, steps)
    .filter((change) => !explicit.has(rowKey(change)))];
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
