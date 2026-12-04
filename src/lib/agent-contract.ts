import { isDay, todayLA } from "./dates.ts";
import { FLEXIBLE_MEAL_SCENES, FOOD_WEIGHT_BASES, LOAD_MODES, isRir, MEALS, NUTRITION_ORIGINS, MUSCLES, WORKOUT_KINDS, WORKOUT_MEASUREMENT_LIMITS, type Exercise, type FoodLog, type Meal,
  type FlexibleMealScene, type FoodWeightBasis, type Muscle, type Nutrition, type NutritionOrigin, type StrengthSet, type WorkoutMeasurements } from "./model.ts";
import type { MealIntent } from "./meal-intent.ts";
import { foodTotals, nutritionEvidence, round } from "./nutrition.ts";

export const AGENT_TOKEN = /^cut_[A-Za-z0-9_-]{43}$/;
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,128}$/;
export const FOOD_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const MAX_AGENT_BODY = 36_000;

type ExternalNutrition = { kcal: number; protein_g: number; carbs_g: number; fat_g: number };
export type AgentFood = ExternalNutrition & {
  name: string; amount: number; unit: string; grams: number | null; source: "estimate" | "label" | "manual"; note: string;
  weight_basis?: FoodWeightBasis; estimated_portion?: boolean; nutrition_origin?: NutritionOrigin;
  range?: { low: ExternalNutrition; high: ExternalNutrition };
};

export class AgentInputError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AgentInputError("invalid_body", "Expected a JSON object.");
  return value as Record<string, unknown>;
}
function text(value: unknown, field: string, length: number, allowEmpty = false) {
  if (typeof value !== "string" || (!allowEmpty && !value.trim()) || value.trim().length > length || /[\u0000-\u001f]/.test(value)) {
    throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  }
  return value.trim();
}
function valueIn(n: unknown, min: number, max: number, field: string) {
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  return round(n, 3);
}

const nutrients = { kcal: 20_000, protein_g: 3000, carbs_g: 3000, fat_g: 3000 } as const;
function externalValues(body: Record<string, unknown>): ExternalNutrition {
  return Object.fromEntries(Object.entries(nutrients).map(([key, max]) => [key, valueIn(body[key], 0, max, key)])) as ExternalNutrition;
}

export function normalizeAgentFood(value: unknown): AgentFood {
  const body = object(value);
  const name = text(body.name, "name", 140);
  const amount = valueIn(body.amount, 0.001, 10_000, "amount");
  const unit = text(body.unit, "unit", 16).toLowerCase();
  const grams = body.grams == null ? (unit === "g" ? amount : null) : valueIn(body.grams, 0.001, 20_000, "grams");
  if (unit === "g" && grams !== amount) throw new AgentInputError("invalid_grams", "For unit g, grams must equal amount.");
  const source = body.source ?? "estimate";
  if (source !== "estimate" && source !== "label" && source !== "manual") throw new AgentInputError("invalid_source", "Use estimate, label or manual.");
  const result: AgentFood = { name, amount, unit, grams, ...externalValues(body), source,
    note: body.note == null ? "" : text(body.note, "note", 350, true) };
  if (body.nutrition_origin != null) {
    const origin = NUTRITION_ORIGINS.find((choice) => choice === body.nutrition_origin);
    if (!origin) throw new AgentInputError("invalid_nutrition_origin", "Use a supported nutrition origin.");
    result.nutrition_origin = origin;
  }
  if (body.weight_basis != null) {
    const basis = FOOD_WEIGHT_BASES.find((choice) => choice === body.weight_basis);
    if (!basis) throw new AgentInputError("invalid_weight_basis", "Use raw, cooked, dry or as_served.");
    result.weight_basis = basis;
  }
  if (body.estimated_portion != null) {
    if (typeof body.estimated_portion !== "boolean") throw new AgentInputError("invalid_field", "Use a boolean for estimated_portion.");
    result.estimated_portion = body.estimated_portion;
  }
  if (body.range != null) {
    if (source !== "estimate") throw new AgentInputError("invalid_range", "A nutrition range requires source estimate.");
    const range = object(body.range);
    const low = externalValues(object(range.low));
    const high = externalValues(object(range.high));
    for (const key of Object.keys(nutrients) as (keyof ExternalNutrition)[]) {
      if (low[key] > result[key] || high[key] < result[key]) throw new AgentInputError("invalid_range", `Range must contain ${key}.`);
    }
    result.range = { low, high };
  }
  return result;
}

export function agentDate(value: unknown, today = todayLA()) {
  if (typeof value !== "string" || !isDay(value) || value > today || value.slice(0, 4) === "0000") {
    throw new AgentInputError("invalid_date", "Use YYYY-MM-DD in America/Los_Angeles. Future dates are unavailable.");
  }
  return value;
}

function agentMeal(value: unknown) {
  if (typeof value !== "string" || !(MEALS as readonly string[]).includes(value)) throw new AgentInputError("invalid_meal", "Use breakfast, lunch, dinner or snack.");
  return value as Meal;
}

export function normalizeAgentBatch(value: unknown, today = todayLA()) {
  const body = object(value);
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 24) {
    throw new AgentInputError("invalid_items", "Submit 1–24 food items.");
  }
  const kind = body.input_type ?? "text";
  if (kind !== "photo" && kind !== "text" && kind !== "voice") throw new AgentInputError("invalid_input_type", "Use text, voice or photo.");
  const items = body.items.map(normalizeAgentFood);
  const intent = body.meal_intent;
  const scene = body.meal_scene;
  const mark = body.flexible_mark;
  const addition = body.meal_addition;
  if ((intent !== undefined && intent !== "flexible" && intent !== "regular" && intent !== "uncertain") ||
    (scene !== undefined && !FLEXIBLE_MEAL_SCENES.some((value) => value === scene)) ||
    (addition !== undefined && typeof addition !== "boolean") ||
    (mark !== undefined && typeof mark !== "boolean") || (mark === true && intent === "regular")) {
    throw new AgentInputError("invalid_meal_intent", "Use supported meal intent and scene fields.");
  }
  if (kind === "photo" && items.some((item) => item.source !== "estimate")) {
    throw new AgentInputError("photo_requires_estimates", "Use source estimate for photo results.");
  }
  return {
    date: agentDate(body.date ?? today, today), meal: agentMeal(body.meal), items, input_type: kind,
    ...(intent === undefined ? {} : { meal_intent: intent as MealIntent }),
    ...(scene === undefined ? {} : { meal_scene: scene as FlexibleMealScene }),
    ...(mark === undefined ? {} : { flexible_mark: mark }),
    ...(addition === true ? { meal_addition: true } : {}),
    preview: body.preview === true, confirmed: body.confirmed === true, allow_duplicate: body.allow_duplicate === true,
  };
}

export function normalizeAgentUpdate(value: unknown, today = todayLA()) {
  const body = object(value);
  return {
    item: normalizeAgentFood(body.item),
    ...(body.date == null ? {} : { date: agentDate(body.date, today) }),
    ...(body.meal == null ? {} : { meal: agentMeal(body.meal) }),
  };
}

// Training entries use the same shape and safe limits as the website form.
function workoutMuscle(value: unknown): Muscle {
  const muscle = MUSCLES.find((choice) => choice === value);
  if (!muscle) throw new AgentInputError("invalid_muscle", "Use chest, back, shoulders, legs, arms or core.");
  return muscle;
}

function workoutArray(value: unknown, max: number, field: string) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  return value;
}

export function workoutInteger(value: unknown, max: number, field: string) {
  if (typeof value !== "number" || !Number.isInteger(value)) throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  return valueIn(value, 1, max, field);
}

export function agentWorkoutKind(value: unknown) {
  const kind = WORKOUT_KINDS.find((choice) => choice === value);
  if (!kind) throw new AgentInputError("invalid_workout_kind", `Use one of ${WORKOUT_KINDS.join(", ")}.`);
  return kind;
}

// Preserve the recorded precision of these measurements.
function workoutNumber(value: unknown, field: string, min: number, max: number, exclusiveMin = false) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (exclusiveMin && value === min)) {
    throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  }
  return value;
}

function workoutLabel(value: unknown, field: string) {
  if (typeof value !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
    throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  }
  const label = value.trim();
  if (!label || Array.from(label).length > WORKOUT_MEASUREMENT_LIMITS.textLength) {
    throw new AgentInputError("invalid_field", `Invalid ${field}.`);
  }
  return label;
}

function workoutDeviceCalories(value: unknown) {
  const device = object(value);
  const { kcal, source, kind } = device;
  if ((kind !== "active" && kind !== "total" && kind !== "unknown")
    || Object.keys(device).some((field) => !["kcal", "source", "kind"].includes(field))) {
    throw new AgentInputError("invalid_field", "Use a device calorie reading with kcal, source and kind (active, total or unknown).");
  }
  return { kcal: workoutNumber(kcal, "device_calories.kcal", 0, WORKOUT_MEASUREMENT_LIMITS.kcal),
    source: workoutLabel(source, "device_calories.source"), kind };
}

const workoutMeasurements = {
  intensity(value: unknown) {
    if (value !== "light" && value !== "moderate" && value !== "vigorous") {
      throw new AgentInputError("invalid_field", "Use light, moderate or vigorous for intensity.");
    }
    return value;
  },
  speed_kph: (value: unknown) => workoutNumber(value, "speed_kph", 0, WORKOUT_MEASUREMENT_LIMITS.speedKph, true),
  grade_percent: (value: unknown) => workoutNumber(value, "grade_percent", WORKOUT_MEASUREMENT_LIMITS.gradePercent.min,
    WORKOUT_MEASUREMENT_LIMITS.gradePercent.max),
  distance_km: (value: unknown) => workoutNumber(value, "distance_km", 0, WORKOUT_MEASUREMENT_LIMITS.distanceKm, true),
  device_calories: workoutDeviceCalories,
  active_calories_override: (value: unknown) => workoutNumber(value, "active_calories_override", 0, WORKOUT_MEASUREMENT_LIMITS.kcal),
  activity_name: (value: unknown) => workoutLabel(value, "activity_name"),
};
export const WORKOUT_MEASUREMENT_FIELDS = Object.keys(workoutMeasurements);

export function normalizeWorkoutMeasurements(body: Record<string, unknown>) {
  const result: Record<string, unknown> = {};
  for (const [field, normalize] of Object.entries(workoutMeasurements)) {
    if (body[field] != null) result[field] = normalize(body[field]);
  }
  return result;
}

export function normalizeStrengthRole(value: unknown) {
  if (value === "auto" || value === "main" || value === "accessory") return value;
  throw new AgentInputError("invalid_strength_role", "Use auto, main or accessory.");
}

export function normalizeAgentSet(value: unknown): StrengthSet {
  const set = object(value);
  if (Object.keys(set).some((key) => !["weight", "unit", "reps", "rir", "warmup", "note"].includes(key))) {
    throw new AgentInputError("invalid_set", "Use weight, unit, reps, RIR, warm-up or note.");
  }
  const unit = set.unit ?? null;
  if (unit !== null && unit !== "lb" && unit !== "kg") throw new AgentInputError("invalid_unit", "Use lb, kg or null.");
  const { rir, warmup } = set;
  if (rir != null && !isRir(rir)) throw new AgentInputError("invalid_rir", "Use 0–4, where 4 means 4+.");
  if (warmup != null && typeof warmup !== "boolean") throw new AgentInputError("invalid_set", "Use a boolean for warmup.");
  return { weight: set.weight == null ? null : valueIn(set.weight, 0, 2500, "weight"), unit,
    reps: set.reps == null ? null : workoutInteger(set.reps, 300, "reps"),
    ...(isRir(rir) ? { rir } : {}), ...(typeof warmup === "boolean" ? { warmup } : {}),
    ...(set.note == null ? {} : { note: text(set.note, "note", 120, true) }) };
}

export function normalizeAgentMove(value: unknown) {
  const move = object(value);
  const mode = LOAD_MODES.find((choice) => choice === (move.mode ?? "unknown"));
  const exerciseId = move.exerciseId;
  if (!mode || (exerciseId != null && (typeof exerciseId !== "string" || !FOOD_ID.test(exerciseId)))
    || (move.dumbbells != null && move.dumbbells !== 1 && move.dumbbells !== 2)
    || Object.keys(move).some((key) => !["exerciseId", "name", "muscle", "mode", "variant", "dumbbells", "bar", "sets"].includes(key))) {
    throw new AgentInputError("invalid_exercise", "Check the exercise and equipment setup.");
  }
  const bar = move.bar == null ? undefined : object(move.bar);
  if (bar && (mode !== "plates" || (bar.unit !== "lb" && bar.unit !== "kg"))) {
    throw new AgentInputError("invalid_bar", "The optional bar weight needs lb or kg for plates-only loads.");
  }
  const sets = workoutArray(move.sets, 60, "sets").map(normalizeAgentSet);
  if (mode === "bodyweight" && sets.some(({ weight }) => weight !== null)) {
    throw new AgentInputError("invalid_set", "Use a loaded mode when external weight is recorded.");
  }
  return { ...(exerciseId ? { exerciseId } : {}), name: text(move.name, "name", 70), muscle: workoutMuscle(move.muscle),
    mode, variant: move.variant == null ? "" : text(move.variant, "variant", 70, true), sets,
    ...(move.dumbbells != null ? { dumbbells: move.dumbbells } : {}),
    ...(bar ? { bar: { weight: valueIn(bar.weight, 0, 2500, "bar.weight"), unit: bar.unit } } : {}) };
}

// A workout can record a movement before the user supplies any sets.
export function normalizeAgentWorkout(value: unknown, today = todayLA()) {
  const body = object(value);
  const kind = agentWorkoutKind(body.kind);
  const muscles = [...new Set(workoutArray(body.muscles, 6, "muscles").map(workoutMuscle))];
  const exercises: Exercise[] = workoutArray(body.exercises, 30, "exercises").map((value) => {
    const move = object(value);
    if (move.unit !== "lb" && move.unit !== "kg") throw new AgentInputError("invalid_unit", "Use lb or kg for exercise weights.");
    return { name: text(move.name, "name", 70), muscle: workoutMuscle(move.muscle),
      weight: valueIn(move.weight, 0, 2500, "weight"), unit: move.unit,
      sets: workoutInteger(move.sets, 100, "sets"), reps: workoutInteger(move.reps, 300, "reps") };
  });
  const details = workoutArray(body.strength_details, 25, "strength_details").map(normalizeAgentMove);
  if ((details.length && exercises.length) || details.reduce((count, move) => count + move.sets.length, 0) > 180) {
    throw new AgentInputError("invalid_workout_details", "Use detailed or grouped exercises and no more than 180 detailed sets.");
  }
  const role = body.strength_role == null ? undefined : normalizeStrengthRole(body.strength_role);
  const hasStrengthDetails = muscles.length > 0 || exercises.length > 0 || details.length > 0;
  if ((kind === "strength") !== hasStrengthDetails || (kind !== "strength" && role)) {
    throw new AgentInputError("invalid_workout_details", "Strength requires at least one muscle group or exercise. Use those fields only for strength.");
  }
  return { date: agentDate(body.date ?? today, today), kind, muscles, exercises,
    ...(details.length ? { strength_details: details } : {}), ...(role ? { strength_role: role } : {}),
    minutes: body.minutes == null ? null : workoutInteger(body.minutes, 600, "minutes"),
    note: body.note == null ? "" : text(body.note, "note", 500, true), ...normalizeWorkoutMeasurements(body) };
}

export function agentRevision(header: string | null) {
  const match = /^"?(\d{1,10})"?$/.exec(header ?? "");
  if (!match || match[0].startsWith('"') !== match[0].endsWith('"') || Number(match[1]) < 1 || Number(match[1]) > 2_147_483_646) {
    throw new AgentInputError("if_match_required", "Supply If-Match with the revision returned by GET.", 428);
  }
  return Number(match[1]);
}

function convert(values: Nutrition): ExternalNutrition {
  return { kcal: round(values.kcal, 2), protein_g: round(values.protein, 2), carbs_g: round(values.carbs, 2), fat_g: round(values.fat, 2) };
}

export function apiFoodRow({ id, revision, payload }: { id?: string; revision?: number; payload: FoodLog }) {
  const macros = foodTotals(payload);
  return {
    ...(id ? { id, revision } : {}), date: payload.day, meal: payload.meal, name: payload.name,
    amount: payload.amount, unit: payload.unit, grams: payload.grams,
    ...(macros ? convert(macros.total) : {}),
    source: payload.spec?.source, nutrition_origin: nutritionEvidence(payload).origin,
    nutrition_uncertain: nutritionEvidence(payload).uncertain, ...(payload.spec?.fdcId ? { fdc_id: payload.spec.fdcId } : {}),
    estimated_portion: payload.estimatedPortion, ...(payload.weightBasis ? { weight_basis: payload.weightBasis } : {}),
    ...(macros?.bounds ? { range: { low: convert(macros.bounds.low), high: convert(macros.bounds.high) } } : {}),
    note: payload.note,
  };
}

// Expose observations and the override as separate values.
export function apiWorkoutMeasurements(payload: WorkoutMeasurements) {
  const device = payload.deviceCalories;
  return {
    intensity: payload.intensity ?? undefined,
    speed_kph: payload.speedKph ?? undefined,
    grade_percent: payload.gradePercent ?? undefined,
    distance_km: payload.distanceKm ?? undefined,
    device_calories: device == null ? undefined : { kcal: device.kcal, source: device.source, kind: device.kind },
    active_calories_override: payload.activeCaloriesOverride ?? undefined,
    activity_name: payload.activityName ?? undefined,
  };
}
