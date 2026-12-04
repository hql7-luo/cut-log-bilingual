import { ACTIVITY_LABELS, MEAL_LABELS, MUSCLE_LABELS, recordsOf, WORKOUT_LABELS, type Row, type Workout } from "./model.ts";
import { foodTotals, round, sourceLabel } from "./nutrition.ts";
import { translate, type Language } from "./locale.ts";
import type { SleepData } from "./sleep.ts";
import { loadNames } from "./strength.ts";

type CsvCell = string | number | null | undefined;

function cell(value: CsvCell) {
  const text = value == null ? "" : String(value);
  // Spreadsheet programs can execute cells interpreted as formulas.
  const safe = typeof value === "string" && /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function recordsCsv(rows: Row[], language: Language = "zh", sleep?: SleepData) {
  const clean = rows.filter((row) => !row.sample);
  const t = (text?: string) => text === undefined ? undefined : translate(language, text);
  const data: CsvCell[][] = [
    ["记录类型", "日期", "餐次或活动", "名称", "数量", "单位", "总克重", "热量 kcal", "蛋白质 g", "碳水 g", "脂肪 g",
      "来源", "时长 min", "肌群", "重量", "重量单位", "组数", "每组次数", "体重 kg", "备注", "结构化数据",
      "记录 ID", "动作设置", "组序号", "组类型", "入睡", "起床", "核心睡眠 min", "深睡 min", "REM min", "清醒 min"].map(t),
  ];
  const workoutColumns = data[0].length;
  data[0].push(...["活动名称", "训练强度", "平均速度（km/h）", "平均坡度（%）", "距离（km）", "设备热量（kcal）",
    "设备来源", "设备热量类型", "手动活动热量（kcal）"].map(t), "RIR");

  // Record session measurements once and preserve the existing export column positions.
  function addWorkoutRow(line: CsvCell[], workout?: Workout) {
    if (workout) {
      const device = workout.deviceCalories;
      const values = [workout.activityName, workout.intensity, workout.speedKph, workout.gradePercent,
        workout.distanceKm, device?.kcal, device?.source, device?.kind, workout.activeCaloriesOverride];
      values.forEach((value, index) => { line[workoutColumns + index] = value; });
    }
    data.push(line);
  }

  for (const { payload } of recordsOf(clean, "food")) {
    const values = foodTotals(payload)?.total;
    data.push([t("饮食"), payload.day, t(MEAL_LABELS[payload.meal]), t(payload.name), payload.amount, t(payload.unit), payload.grams,
      values && round(values.kcal, 2), values && round(values.protein, 2), values && round(values.carbs, 2), values && round(values.fat, 2),
      t(sourceLabel(payload)), null, null, null, null, null, null, null, t(payload.note || payload.spec?.note), JSON.stringify(payload)]);
  }
  for (const { id, payload } of recordsOf(clean, "workout")) {
    if (payload.strengthDetails?.length) {
      addWorkoutRow([t("训练"), payload.day, t(WORKOUT_LABELS[payload.kind]), payload.activityName, null, null, null, null, null, null,
        null, null, payload.minutes, null, null, null, null, null, null, payload.note, JSON.stringify(payload), id], payload);
      for (const move of payload.strengthDetails) for (const [index, set] of move.sets.entries()) {
        const setup = [loadNames[move.mode][language === "en" ? 1 : 0], move.variant].filter(Boolean).join(" · ");
        const line: CsvCell[] = [language === "en" ? "Set" : "训练组", payload.day, t(WORKOUT_LABELS[payload.kind]), t(move.name), null, null, null, null, null, null,
          null, null, null, t(MUSCLE_LABELS[move.muscle]), set.weight, set.weight === null ? null : set.unit, null, set.reps, null, set.note, null, id,
          setup, index + 1, set.warmup ? (language === "en" ? "Warm-up" : "热身") : (language === "en" ? "Working" : "正式")];
        line[data[0].length - 1] = set.rir === 4 ? "4+" : set.rir;
        data.push(line);
      }
      continue;
    }
    const moves = payload.exercises.length ? payload.exercises : [null];
    // Duration belongs to the session, even when the export has one row per exercise.
    for (const [index, move] of moves.entries()) addWorkoutRow([t("训练"), payload.day, t(WORKOUT_LABELS[payload.kind]), move ? t(move.name) : payload.activityName,
      null, null, null, null, null, null,
      null, null, index === 0 ? payload.minutes : null, move ? t(MUSCLE_LABELS[move.muscle]) : null, move?.weight, move?.unit, move?.sets, move?.reps,
      null, payload.note, JSON.stringify(payload), id], index === 0 ? payload : undefined);
  }
  for (const { id, payload } of recordsOf(clean, "flexible_meal")) {
    if (payload.marked === false) continue;
    data.push([language === "en" ? "Flexible Meal" : "放纵餐", payload.day,
      t(MEAL_LABELS[payload.meal]), null, ...Array(15).fill(null), payload.note, JSON.stringify(payload), id]);
  }
  for (const { payload } of recordsOf(clean, "weight")) data.push([t("体重"), payload.day, ...Array(16).fill(null), payload.kg]);
  for (const { payload } of recordsOf(clean, "activity")) data.push([t("活动类型"), payload.day, t(ACTIVITY_LABELS[payload.activity])]);
  for (const row of clean) {
    if (row.payload && (row.kind === "profile" || row.kind === "food_day" || row.kind === "strength_exercise" || row.kind === "meal_combo" || row.kind === "health_event" || row.kind.endsWith("_preset"))) {
      data.push([row.kind, row.kind === "food_day" ? row.id : row.kind === "health_event" ? (row.payload as import("./model.ts").HealthEvent).start : null, null, row.id, ...Array(16).fill(null), JSON.stringify(row.payload)]);
    }
  }
  for (const { id, payload } of recordsOf(clean, "sleep_segments")) {
    for (const segment of payload.segments) {
      const line: CsvCell[] = [language === "en" ? "Sleep segment" : "睡眠分段", payload.day, segment.kind, null,
        ...Array(8).fill(null), Math.round((Date.parse(segment.endAt) - Date.parse(segment.startAt)) / 60_000),
        ...Array(7).fill(null), JSON.stringify(segment), id, null, null, null, segment.startAt, segment.endAt];
      data.push(line);
    }
  }
  for (const night of sleep?.nights ?? []) {
    data.push([t("睡眠"), night.day, null, null, null, null, null, null, null, null, null, "Muse · Apple Health",
      night.asleep_minutes, null, null, null, null, null, null, null, JSON.stringify(night), night.day, null, null, null,
      night.start_at, night.end_at, night.core_minutes, night.deep_minutes, night.rem_minutes, night.awake_minutes]);
  }
  for (const report of sleep?.reports ?? []) {
    data.push([language === "en" ? "Sleep report" : "睡眠报告", report.day, report.kind, null,
      ...Array(7).fill(null), "Muse", ...Array(7).fill(null), report.summary, JSON.stringify(report)]);
  }
  const columns = data[0].length;
  return "\ufeff" + data.map((line) => Array.from({ length: columns }, (_, index) => cell(line[index])).join(",")).join("\r\n");
}

export function downloadCsv(rows: Row[], today: string, language: Language = "zh", sleep?: SleepData) {
  const url = URL.createObjectURL(new Blob([recordsCsv(rows, language, sleep)], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `cut-log-${today}.csv`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
