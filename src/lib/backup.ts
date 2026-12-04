import { isDay, todayLA } from "./dates.ts";
import { normalizedSleepSegments, validSleepSourceSessions } from "./sleep.ts";
import type { StepDay } from "./steps.ts";
import { FLEXIBLE_MEAL_SCENES, HEALTH_EVENT_KINDS, isRir, MEALS, NUTRITION_ORIGINS, WORKOUT_KINDS, rowKey, type Change, type Row } from "./model.ts";

export const MAX_BACKUP_BYTES = 8 * 1024 * 1024;
export const BACKUP_KINDS = ["profile", "food", "food_day", "workout", "weight", "activity", "food_preset", "workout_preset", "strength_exercise", "meal_combo", "health_event", "flexible_meal", "sleep_segments"] as const;

type ObjectValue = Record<string, unknown>;
type SavedRecord = Omit<Change, "payload"> & { payload: NonNullable<Change["payload"]> };
type SavedNight = { night: ObjectValue; correction: ObjectValue | null };
export type BackupData = { records: SavedRecord[]; nights: SavedNight[]; reports: ObjectValue[]; steps: StepDay[] };
export type BackupScope = "account" | "demo";
export type Backup = { format: "daybaseline-backup"; version: 3; createdAt: string; scope: BackupScope; data: BackupData };
export type RestoreCounts = { add: number; duplicate: number; conflict: number; ticket: string };

const object = (value: unknown): value is ObjectValue => !!value && typeof value === "object" && !Array.isArray(value);
const day = (value: unknown): value is string => typeof value === "string" && isDay(value);
const stamp = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const text = (value: unknown): value is string => typeof value === "string";
const id = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(value);
const secretField = /^(?:proto|prototype|constructor|userid|ownerid|password|passwd|passphrase|authorization|cookie|session|accesstoken|refreshtoken|idtoken|token|privatekey|apikey|servicekey|servicerolekey|credential|credentials|clientsecret|secret|signingkey|supabasekey|supabasepublishablekey)$/i;
const secretText = /(?:\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|\b(?:sk-(?:proj-)?|sb_(?:publishable|secret)_|db_(?:sleep|records)_|cl_|cut_|records_|sleep_|github_pat_|gh[pousr]_)[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/g;

// Export data fields only. Strip credential-shaped keys and recognizable credentials in notes.
export function cleanBackup(value: unknown, depth = 0): unknown {
  if (depth > 25) throw new Error("invalid backup depth");
  if (typeof value === "string") return value.replace(secretText, "[redacted]");
  if (Array.isArray(value)) return value.map((entry) => cleanBackup(entry, depth + 1));
  if (!object(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !secretField.test(key.replace(/[^a-z0-9]/gi, "")))
    .map(([key, entry]) => [key, cleanBackup(entry, depth + 1)]));
}

function normalizedRecord(entry: unknown, scope: BackupScope): SavedRecord {
  if (!object(entry) || !text(entry.kind) || !id(entry.id) || !object(entry.payload)
    || !BACKUP_KINDS.some((kind) => kind === entry.kind)) throw new Error("invalid backup record");
  const p = entry.payload;
  const type = entry.kind as SavedRecord["kind"];
  const nutrition = (value: unknown) => object(value) && ["kcal", "protein", "carbs", "fat"].every((key) => finite(value[key]));
  const foodSpec = (value: unknown) => object(value) && text(value.name) && nutrition(value.base) && object(value.portions);
  const workout = () => WORKOUT_KINDS.some((kind) => kind === p.kind) && Array.isArray(p.exercises)
    && (p.strengthRole === undefined || (p.kind === "strength" && ["auto", "main", "accessory"].includes(String(p.strengthRole))))
    && (p.muscles === undefined || Array.isArray(p.muscles))
    && (p.strengthDetails === undefined || (Array.isArray(p.strengthDetails) && p.strengthDetails.every((move) =>
      object(move) && text(move.name) && Array.isArray(move.sets) && move.sets.every((set) => object(set) && (set.reps === null || finite(set.reps)) && (set.rir === undefined || isRir(set.rir))))));
  const valid = {
    profile: () => entry.id === "personal" && ["height", "weight", "goalWeight", "protein", "fat"].every((key) => finite(p[key]))
      && (p.energyCalibrations === undefined || Array.isArray(p.energyCalibrations))
      && (p.bodyMeasurements === undefined || Array.isArray(p.bodyMeasurements))
      && (p.strengthHistoryLinks === undefined || Array.isArray(p.strengthHistoryLinks))
      && (p.flexibleMealsPerWeek == null || (typeof p.flexibleMealsPerWeek === "number" &&
        Number.isInteger(p.flexibleMealsPerWeek) && p.flexibleMealsPerWeek >= 1 && p.flexibleMealsPerWeek <= 7))
      && (p.flexibleAuto === undefined || typeof p.flexibleAuto === "boolean")
      && (p.flexibleThresholdKcal == null || (typeof p.flexibleThresholdKcal === "number" && Number.isInteger(p.flexibleThresholdKcal) &&
        p.flexibleThresholdKcal >= 300 && p.flexibleThresholdKcal <= 6000))
      && (p.smartFlexibleMeals === undefined || typeof p.smartFlexibleMeals === "boolean")
      && (p.smartFoodCompletion === undefined || typeof p.smartFoodCompletion === "boolean")
      && (p.trainingCycle === undefined || object(p.trainingCycle)),
    food: () => day(p.day) && text(p.name) && finite(p.amount) && text(p.unit) && MEALS.some((meal) => meal === p.meal)
      && (p.nutritionOrigin === undefined || NUTRITION_ORIGINS.some((origin) => origin === p.nutritionOrigin))
      && (p.spec == null || foodSpec(p.spec)) && (p.mealScene === undefined || FLEXIBLE_MEAL_SCENES.some((scene) => scene === p.mealScene)),
    sleep_segments: () => day(p.day) && p.day === entry.id && normalizedSleepSegments(p.day, p.segments) !== null,
    flexible_meal: () => day(p.day) && MEALS.some((meal) => meal === p.meal)
      && entry.id === [p.day, p.meal].join("-") && typeof p.note === "string" && p.note.length <= 500
      && (p.scene === undefined || FLEXIBLE_MEAL_SCENES.some((scene) => scene === p.scene))
      && (p.marked === undefined || p.marked === false)
      && (p.source === undefined || p.source === "manual" || p.source === "automatic")
      && Array.isArray(p.foodIds) && p.foodIds.length > 0 && p.foodIds.every((id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id)),
    food_day: () => day(p.day) && p.day === entry.id && (p.complete === undefined || typeof p.complete === "boolean") && (p.target == null || nutrition(p.target)),
    workout: () => day(p.day) && workout(),
    weight: () => day(p.day) && p.day === entry.id && finite(p.kg) && p.kg > 0,
    activity: () => day(p.day) && p.day === entry.id && ["rest", "strength", "basketball", "both"].includes(String(p.activity)),
    health_event: () => HEALTH_EVENT_KINDS.some((category) => category === p.category)
      && day(p.start) && day(p.end) && p.start <= p.end && text(p.title) && p.title.length <= 60
      && (p.category !== "other" || Boolean(p.title.trim())) && text(p.note) && p.note.length <= 400,
    meal_combo: () => text(p.name) && p.name.trim().length >= 1 && p.name.length <= 60
      && MEALS.some((meal) => meal === p.meal) && Array.isArray(p.items) && p.items.length >= 1 && p.items.length <= 16
      && p.items.every((item) => object(item) && text(item.name) && finite(item.amount) && item.amount > 0
        && item.amount <= 10000 && text(item.unit) && foodSpec(item.spec)),
    food_preset: () => foodSpec(p.spec) && finite(p.amount) && text(p.unit),
    workout_preset: () => text(p.name) && workout(),
    strength_exercise: () => p.exerciseId === entry.id && text(p.name) && (p.unit === "lb" || p.unit === "kg"),
  }[type]();
  if (!valid) throw new Error("invalid backup payload");
  return { kind: type, id: entry.id, payload: p as SavedRecord["payload"],
    ...(scope === "demo" && entry.sample === true ? { sample: true } : {}) };
}

// Keep the Apple Health source and the owner's override separate in the archive.
function normalizedStep(entry: unknown): StepDay {
  const count = (value: unknown): value is number => finite(value) && Number.isInteger(value) && value >= 0 && value <= 200000;
  const stepStamp = (value: unknown): value is string => stamp(value) && /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  if (!object(entry) || !day(entry.day) || !count(entry.steps) || (entry.override_steps !== null && !count(entry.override_steps))
    || typeof entry.is_final !== "boolean" || !stepStamp(entry.observed_at) || !stepStamp(entry.received_at)
    || entry.day > todayLA(new Date(entry.observed_at))) throw new Error("invalid step backup");
  return { day: entry.day, steps: entry.steps, override_steps: entry.override_steps, is_final: entry.is_final,
    observed_at: entry.observed_at, received_at: entry.received_at };
}

// Version 1 used flat records and raw sleep entries. Version 2 did not contain steps.
export function parseBackup(input: unknown, scope: BackupScope): Backup {
  const root = cleanBackup(input);
  if (!object(root) || root.format !== "daybaseline-backup" || !stamp(root.createdAt)
    || (root.version !== 1 && root.version !== 2 && root.version !== 3) || root.scope !== scope) throw new Error("invalid backup version or scope");
  const v1 = root.version === 1;
  const inputData = v1 && !object(root.data)
    ? { records: root.records, nights: root.nights ?? [], reports: root.reports ?? [] } : root.data;
  if (!object(inputData) || !Array.isArray(inputData.records) || !Array.isArray(inputData.nights) || !Array.isArray(inputData.reports)
    || (scope === "demo" && (inputData.nights.length || inputData.reports.length))) throw new Error("invalid backup data");
  const inputSteps = root.version < 3 ? [] : inputData.steps;
  if (!Array.isArray(inputSteps) || inputData.records.length + inputData.nights.length + inputData.reports.length + inputSteps.length > 15000)
    throw new Error("invalid step backup");
  const steps = inputSteps.map(normalizedStep);
  const records = inputData.records.map((entry) => normalizedRecord(entry, scope));
  const nights = inputData.nights.map((entry): SavedNight => {
    if (!object(entry)) throw new Error("invalid sleep data");
    const night = v1 ? entry.night ?? entry.raw ?? entry : entry.night;
    const correction = entry.correction ?? null;
    if (!object(night) || !day(night.day) || !stamp(night.start_at) || !stamp(night.end_at)
      || !stamp(night.observed_at) || !finite(night.asleep_minutes)
      || (night.source_sessions != null && !validSleepSourceSessions(night.day, night.source_sessions))
      || (correction !== null && (!object(correction) || !object(correction.edits) || !stamp(correction.updated_at)))) {
      throw new Error("invalid sleep data");
    }
    return { night, correction };
  });
  const reports = inputData.reports.map((entry) => {
    if (!object(entry) || !day(entry.day) || !["daily", "weekly"].includes(String(entry.kind))
      || !stamp(entry.observed_at) || !text(entry.summary) || !text(entry.advice)) throw new Error("invalid health report");
    return entry;
  });
  for (const keys of [records.map(rowKey), nights.map(({ night }) => night.day), reports.map(({ kind, day }) => `${kind}:${day}`), steps.map(({ day }) => day)]) {
    if (new Set(keys).size !== keys.length) throw new Error("duplicate record identifier in backup");
  }
  return { format: "daybaseline-backup", version: 3, createdAt: root.createdAt, scope, data: { records, nights, reports, steps } };
}

export function createBackup(scope: BackupScope, data: Omit<BackupData, "steps"> & { steps?: StepDay[] }, now = new Date()) {
  return parseBackup({ format: "daybaseline-backup", version: 3, createdAt: now.toISOString(), scope, data: { ...data, steps: data.steps ?? [] } }, scope);
}

export function demoBackupData(rows: Row[], steps: StepDay[] = []): BackupData {
  return { records: rows.flatMap(({ kind, id, payload, sample }) => payload === null ? [] : [{ kind, id, payload, ...(sample ? { sample } : {}) }]), nights: [], reports: [], steps };
}

export function backupDates(data: BackupData) {
  const dates = [...data.records.flatMap(({ payload }) => {
    const saved = payload as ObjectValue;
    return [saved.day, ...["bodyMeasurements", "energyCalibrations"].flatMap((key) => {
      const values = saved[key];
      return Array.isArray(values) ? values.map((entry) => entry?.day ?? entry?.fromDay) : [];
    })].filter(day);
  }), ...data.nights.map(({ night }) => night.day).filter(day), ...data.reports.map((report) => report.day).filter(day), ...data.steps.map((step) => step.day)].sort();
  return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null;
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])]));
}

// Local restore uses the same safe-merge rules and rechecks the preview in the storage transaction.
export function planLocalRestore(data: BackupData, rows: Record<string, Row>, steps: StepDay[] = []) {
  const additions: SavedRecord[] = [];
  let duplicate = 0;
  let conflict = 0;
  const decisions = data.records.map((incoming) => {
    const existing = rows[rowKey(incoming)];
    if (!existing) { additions.push(incoming); return "add"; }
    if (JSON.stringify(ordered(incoming.payload)) === JSON.stringify(ordered(existing.payload))) { duplicate++; return "duplicate"; }
    conflict++;
    return "conflict";
  });
  const addedSteps: StepDay[] = [];
  const dates = new Map(steps.map((row) => [row.day, row]));
  const stepDecisions = data.steps.map((incoming) => {
    const existing = dates.get(incoming.day);
    if (!existing) { addedSteps.push(incoming); return "add"; }
    if (JSON.stringify(ordered(incoming)) === JSON.stringify(ordered(existing))) { duplicate++; return "duplicate"; }
    conflict++;
    return "conflict";
  });
  return { additions, addedSteps, duplicate, conflict, add: additions.length + addedSteps.length, ticket: [...decisions, ...stepDecisions].join(",") };
}
