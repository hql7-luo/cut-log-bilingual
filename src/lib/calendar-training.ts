import { MUSCLES, MUSCLE_LABELS, WORKOUT_KINDS, workoutMuscles, type Workout, type Muscle } from "./model.ts";
import type { Language } from "./locale.ts";

const activities = {
  zh: { strength: "力量", basketball: "篮球", running: "跑步", incline: "爬坡", cycling: "骑车", walking: "步行", treadmill: "跑步机", other: "有氧" },
  en: { strength: "Strength", basketball: "Basketball", running: "Run", incline: "Incline", cycling: "Bike", walking: "Walk", treadmill: "Treadmill", other: "Cardio" },
};
const shortEnglish = { strength: "Lift", basketball: "Bball", running: "Run", incline: "Incl.", cycling: "Bike", walking: "Walk", treadmill: "Tread.", other: "Cardio" };
const englishMuscles = { chest: "Chest", back: "Back", shoulders: "Shoulders", legs: "Legs", arms: "Arms", core: "Core" };
const explicitExtra = /^\s*(?:加练|extra(?: (?:strength|workout|session))?)(?=$|[\s()（）:：])/i;

// Use only the recorded types and muscle fields. An explicitly tagged extra session can name its recorded groups.
export function calendarWorkoutSummary(rows: Workout[], language: Language) {
  const regular = new Set<Muscle>();
  const extra = new Set<Muscle>();
  const custom = new Map<string, string>();
  const kinds = new Set<Workout["kind"]>();
  let addedExtra = false;

  for (const row of rows) {
    if (row.kind === "strength") {
      const groups = workoutMuscles(row);
      if (explicitExtra.test(row.note)) {
        addedExtra = true;
        for (const group of groups) extra.add(group);
      } else {
        kinds.add(row.kind);
        for (const group of groups) regular.add(group);
      }
    } else if (row.kind === "other" && row.activityName?.trim()) {
      const name = row.activityName.trim().replace(/\s+/g, " ");
      const key = name.toLowerCase();
      const known = WORKOUT_KINDS.find((kind) => kind !== "strength" &&
        [activities.zh[kind], activities.en[kind], kind].some((label) => label.toLowerCase() === key));
      if (known) kinds.add(known);
      else if (!custom.has(key)) custom.set(key, name);
    } else {
      kinds.add(row.kind);
    }
  }

  const muscles = language === "zh" ? MUSCLE_LABELS : englishMuscles;
  const groupName = (group: Muscle, compact: boolean) => language === "en" && compact && group === "shoulders" ? "Shldr" : muscles[group];
  const names = (compact: boolean) => {
    const labels = MUSCLES.filter((group) => regular.has(group) && !extra.has(group)).map((group) => groupName(group, compact));
    const extraLabels = MUSCLES.filter((group) => extra.has(group)).map((group) => groupName(group, compact));
    if (addedExtra) {
      const tag = language === "zh" ? "加练" : "Extra";
      const groups = extraLabels.join("+");
      labels.push(groups ? language === "zh" ? `加练（${groups}）` : `Extra (${groups})` : tag);
    }
    const strings = compact && language === "en" ? shortEnglish : activities[language];
    if (!regular.size && kinds.has("strength")) labels.push(strings.strength);
    for (const kind of WORKOUT_KINDS) if (kind !== "strength" && kinds.has(kind)) labels.push(strings[kind]);
    return [...labels, ...custom.values()].join(" + ");
  };

  const minutes = rows.flatMap((row) => row.minutes === null ? [] : [row.minutes]);
  return {
    full: names(false), compact: names(true),
    minutes: minutes.length ? minutes.reduce((total, count) => total + count, 0) : null,
    incomplete: minutes.length < rows.length,
  };
}
