import { useLanguage } from "./language";
import { WORKOUT_MEASUREMENT_LIMITS, type DeviceCalories, type WorkoutIntensity, type WorkoutKind,
  type WorkoutMeasurements } from "../lib/model";
import type { Translate } from "../lib/locale";
import { ErrorText, Field } from "./ui";

const intensityLabels: Record<WorkoutIntensity, string> = {
  light: "轻度", moderate: "中等", vigorous: "高强度",
};
const deviceLabels: Record<DeviceCalories["kind"], string> = {
  active: "活动热量", total: "总热量", unknown: "口径不明",
};
const limits = WORKOUT_MEASUREMENT_LIMITS;
const movementFields = [
  { field: "speedKph", label: "平均速度（km/h）", min: 0, max: limits.speedKph },
  { field: "gradePercent", label: "平均坡度（%）", min: limits.gradePercent.min, max: limits.gradePercent.max },
  { field: "distanceKm", label: "距离（km）", min: 0, max: limits.distanceKm },
] as const;

// Keep blank inputs distinct from zero and leave the correction off by default.
type CalorieDraft = { enabled: boolean; kcal: string };
export type WorkoutMeasurementDraft = {
  intensity: WorkoutIntensity | "";
  speedKph: string;
  gradePercent: string;
  distanceKm: string;
  activityName: string;
  device: CalorieDraft & { source: string; kind: DeviceCalories["kind"] };
  correction: CalorieDraft;
};

export function workoutMeasurementDraft(workout?: WorkoutMeasurements): WorkoutMeasurementDraft {
  return {
    intensity: workout?.intensity ?? "",
    speedKph: String(workout?.speedKph ?? ""),
    gradePercent: String(workout?.gradePercent ?? ""),
    distanceKm: String(workout?.distanceKm ?? ""),
    activityName: workout?.activityName ?? "",
    device: {
      enabled: workout?.deviceCalories != null,
      kcal: String(workout?.deviceCalories?.kcal ?? ""),
      source: workout?.deviceCalories?.source ?? "",
      kind: workout?.deviceCalories?.kind ?? "unknown",
    },
    correction: {
      enabled: workout?.activeCaloriesOverride != null,
      kcal: String(workout?.activeCaloriesOverride ?? ""),
    },
  };
}

// Validate workout values before saving them to a local or synced record.
type SessionCalories = Pick<WorkoutMeasurements, "activeCaloriesOverride" | "deviceCalories">;
type ReusableMeasurements = Omit<WorkoutMeasurements, keyof SessionCalories>;

function validWorkoutLabel(label: string) {
  return Array.from(label).length <= limits.textLength && !/[\u0000-\u001f\u007f-\u009f]/.test(label);
}

export function saveWorkoutMeasurements(draft: WorkoutMeasurementDraft, t: Translate):
  { measurements: ReusableMeasurements; session: SessionCalories } | { error: string } {
  const measurements: ReusableMeasurements = {};
  const session: SessionCalories = {};
  if (draft.intensity) measurements.intensity = draft.intensity;
  for (const { field, label, min, max } of movementFields) {
    if (draft[field] === "") continue;
    const value = Number(draft[field]);
    if (!Number.isFinite(value) || value < min || value > max || (min === 0 && value === 0)) {
      return { error: min === 0
        ? t`${t(label)}需大于 0 且不超过 ${max}。`
        : t`${t(label)}需在 ${min} 到 ${max} 之间。` };
    }
    measurements[field] = value;
  }
  const activityName = draft.activityName.trim();
  if (activityName) {
    if (!validWorkoutLabel(activityName)) return { error: t`请填写有效的活动名称（最多 ${limits.textLength} 个字符）。` };
    measurements.activityName = activityName;
  }
  if (draft.device.enabled) {
    const kcal = Number(draft.device.kcal);
    const source = draft.device.source.trim();
    if (!draft.device.kcal.trim() || !Number.isFinite(kcal) || kcal < 0 || kcal > limits.kcal) {
      return { error: t`设备热量需在 0 到 ${limits.kcal} kcal 之间。` };
    }
    if (!source || !validWorkoutLabel(source)) return { error: t`请填写有效的设备来源（最多 ${limits.textLength} 个字符）。` };
    session.deviceCalories = { kcal, source, kind: draft.device.kind };
  }
  if (draft.correction.enabled) {
    const kcal = Number(draft.correction.kcal);
    if (!draft.correction.kcal.trim() || !Number.isFinite(kcal) || kcal < 0 || kcal > limits.kcal) {
      return { error: t`手动活动热量需在 0 到 ${limits.kcal} kcal 之间。` };
    }
    session.activeCaloriesOverride = kcal;
  }
  return { measurements, session };
}

// Show pace fields where relevant, and keep every previously entered value editable.
export function WorkoutMeasurementFields({ kind, draft, change, error }: {
  kind: WorkoutKind;
  draft: WorkoutMeasurementDraft;
  change: (patch: Partial<WorkoutMeasurementDraft>) => void;
  error: string;
}) {
  const { t } = useLanguage();
  const pace = kind !== "strength" && kind !== "basketball";
  const grade = kind === "incline" || kind === "treadmill" || kind === "running" || kind === "walking";
  const fields = movementFields.filter(({ field }) => draft[field] !== "" || (field === "gradePercent" ? grade : pace));
  return <>
    {(kind === "other" || draft.activityName !== "") && <Field label={t("活动名称（选填）")}><input value={draft.activityName}
      maxLength={limits.textLength * 2}
      placeholder={t("例如游泳")} onChange={(event) => change({ activityName: event.target.value })}/></Field>}
    <div className="form-grid workout-movement-fields">
      <Field label={t("训练强度")}><select value={draft.intensity}
        onChange={(event) => change({ intensity: event.target.value as WorkoutMeasurementDraft["intensity"] })}>
        <option value="">{t("未填写")}</option>
        {Object.entries(intensityLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
      </select></Field>
      {fields.map(({ field, label, min, max }) => <Field label={t(label)} key={field}>
        <input type="number" inputMode={min < 0 ? "text" : "decimal"} min={min} max={max} step="any" value={draft[field]}
          onChange={(event) => change({ [field]: event.target.value })}/>
      </Field>)}
    </div>
    <div className="workout-calorie-fields">
      <label className="checkbox"><input type="checkbox" checked={draft.device.enabled}
        onChange={(event) => change({ device: { ...draft.device, enabled: event.target.checked } })}/>
        {t("记录设备热量（供参考）")}
      </label>
      {draft.device.enabled && <div className="form-grid workout-device-fields">
        <Field label={t("设备热量（kcal）")}><input type="number" inputMode="decimal" min={0} max={limits.kcal}
          step="any" required value={draft.device.kcal}
          onChange={(event) => change({ device: { ...draft.device, kcal: event.target.value } })}/></Field>
        <Field label={t("设备热量类型")}><select value={draft.device.kind}
          onChange={(event) => change({ device: { ...draft.device, kind: event.target.value as DeviceCalories["kind"] } })}>
          {Object.entries(deviceLabels).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></Field>
        <Field label={t("设备来源")}><input required maxLength={limits.textLength * 2} value={draft.device.source}
          placeholder="Apple Watch" onChange={(event) => change({ device: { ...draft.device, source: event.target.value } })}/></Field>
      </div>}
      <label className="checkbox"><input type="checkbox" checked={draft.correction.enabled}
        onChange={(event) => change({ correction: { ...draft.correction, enabled: event.target.checked } })}/>
        {t("手动修正活动热量")}
      </label>
      {draft.correction.enabled && <>
        <Field label={t("手动活动热量（kcal）")}><input type="number" inputMode="decimal" min={0} max={limits.kcal}
          step="any" required value={draft.correction.kcal} aria-describedby="workout-correction-help"
          onChange={(event) => change({ correction: { ...draft.correction, kcal: event.target.value } })}/></Field>
        <p className="fine" id="workout-correction-help">{t("使用此值替代本次训练的活动热量估算。")}</p>
      </>}
    </div>
    <ErrorText>{error}</ErrorText>
  </>;
}

// List measured values alongside the workout while labeling calorie provenance.
export function WorkoutMeasurementsSummary({ workout }: { workout: WorkoutMeasurements }) {
  const { t } = useLanguage();
  const items: [string, string][] = [];
  if (workout.intensity) items.push([t("训练强度"), t(intensityLabels[workout.intensity])]);
  if (workout.speedKph != null) items.push([t("平均速度"), `${workout.speedKph} km/h`]);
  if (workout.gradePercent != null) items.push([t("平均坡度"), `${workout.gradePercent}%`]);
  if (workout.distanceKm != null) items.push([t("运动距离"), `${workout.distanceKm} km`]);
  if (workout.deviceCalories) {
    const { kcal, kind, source } = workout.deviceCalories;
    items.push([t("设备热量（供参考）"), `${kcal} kcal · ${t(deviceLabels[kind])} · ${source}`]);
  }
  if (workout.activeCaloriesOverride != null) items.push([t("手动活动热量"), `${workout.activeCaloriesOverride} kcal`]);
  return items.length ? <dl className="workout-measurement-summary">
    {items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl> : null;
}
