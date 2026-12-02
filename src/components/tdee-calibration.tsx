"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState } from "react";
import { calibrateTdee, type CalibrationResult } from "../lib/calibration";
import { calendarStats } from "../lib/calendar";
import { activeCalibration, suggestedIntake } from "../lib/energy";
import type { CalibrationWindow, Profile, Row } from "../lib/model";
import { DEMO_EDITION } from "../lib/public-config";
import { sampleCalibrationRows } from "../lib/sample";
import { number, whole } from "../lib/nutrition";
import { useLanguage } from "./language";
import { Button, CardHead, ErrorText, Modal } from "./ui";

const windows = [14, 30] as const;
const signedWeight = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const copyByLanguage = {
  zh: {
    title: "日消耗校准", window: "校准时间范围", complete: "完整饮食日", weighIns: "称重天数",
    intake: "完整日平均摄入", trend: "校准期体重趋势", training: "日均训练额外消耗",
    tdee: "估算日均总消耗", baseline: "日常消耗基准", todayIntake: "今天的建议摄入",
    food: "饮食记全后，可在饮食页或日历标记。这些日期会用于校准。",
    weight: "称重需分布在前后两半，并覆盖大部分时间范围。",
    workouts: "请补齐已完成训练的时长或确认额外消耗。",
    invalid: "当前记录无法估出有效消耗，请核对摄入和体重。",
    method: "校准以完整日平均摄入和 14 或 30 天的体重趋势估算总消耗，再扣除日均训练额外消耗，得到日常消耗基准。两周均重变化比较相邻的两个 7 天均值。",
    review: "查看校准建议", confirm: "确认应用校准", applied: "已应用此估算",
    effective: "新基准从今天起用于估算消耗和建议摄入。",
  },
  en: {
    title: "Daily burn calibration", window: "Calibration window", complete: "Complete food days", weighIns: "Weigh-in days",
    intake: "Average complete-day intake", trend: "Calibration weight trend", training: "Average extra workout burn",
    tdee: "Estimated average daily burn", baseline: "Daily burn baseline", todayIntake: "Suggested intake today",
    food: "You can mark days complete in Food or Calendar once everything is logged. Calibration uses those days.",
    weight: "Weigh-ins need to span most of the window, with measurements in both halves.",
    workouts: "Add durations or confirm extra burn for completed workouts.",
    invalid: "These logs could not produce a usable burn estimate. Check the intake and weight entries.",
    method: "Calibration uses the weight slope across the selected 14 or 30 days and average complete-day intake. It subtracts average extra workout burn to get the baseline. Recent weekly averages compare two adjacent 7-day windows.",
    review: "Review calibration", confirm: "Apply calibration", applied: "Estimate applied",
    effective: "The new baseline is used from today for burn estimates and suggested intake.",
  },
};

function kcal(value: number | null) {
  return value === null ? "—" : `${whole.format(value)} kcal`;
}

function range(value: ReturnType<typeof suggestedIntake>) {
  if (!value) return "—";
  return value.min === value.max ? kcal(value.min) : `${whole.format(value.min)}–${whole.format(value.max)} kcal`;
}

export function TdeeCalibration({ records, profile, today, confirm, steps }: {
  records: Row[]; profile: Profile; today: string; steps: StepIndex; confirm: (proposal: CalibrationResult) => Promise<void>;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const copy = copyByLanguage[language];
  const [days, setDays] = useState<CalibrationWindow>(14);
  const [pending, setPending] = useState<CalibrationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const example = DEMO_EDITION && records.some(({ sample }) => sample)
    && !records.some(({ sample, kind, payload }) => !sample && payload !== null && ["food", "weight", "workout"].includes(kind));
  const exampleRows = useMemo(() => example ? sampleCalibrationRows(today) : null, [example, today]);
  const result = useMemo(() => calibrateTdee(exampleRows ?? records, profile, today, days, example, steps),
    [exampleRows, records, profile, today, days, example, steps]);
  const active = activeCalibration(profile, today);
  const alreadyApplied = active?.fromDay === today && active.days === days &&
    active.tdee === result.suggestion?.tdee && active.baseline === result.suggestion?.baseline &&
    active.walkingAdjustment === result.suggestion?.walkingAdjustment;

  // Show how the proposed baseline changes today's estimate before the user saves it.
  const candidate = pending?.suggestion;
  const current = candidate ? calendarStats(records, profile, today, today, today, undefined, steps).days[0] : null;
  const candidateProfile = pending && candidate ? { ...profile, energyCalibrations: [
    ...(profile.energyCalibrations ?? []), { ...candidate, fromDay: today, days: pending.days },
  ] } : null;
  const newIntake = candidateProfile
    ? calendarStats(records, candidateProfile, today, today, today, undefined, steps).days[0].intakeRange : null;
  const evidence = [
    { label: copy.complete, value: `${result.completeFoodDays}/${days}` },
    { label: copy.weighIns, value: `${result.weightDays}/${days}` },
    { label: copy.intake, value: kcal(result.averageIntake) },
    { label: copy.trend, value: result.weightChangeKgPerWeek === null ? "—" :
      `${signedWeight.format(result.weightChangeKgPerWeek)} ${en ? "kg/week" : "kg/周"}` },
    { label: copy.training, value: kcal(result.averageTraining) },
    { label: copy.tdee, value: kcal(result.estimatedTdee) },
  ];
  const minimum = en ? `Needs ${result.requiredFoodDays} complete food days and ${result.requiredWeightDays} weigh-in days.` :
    `至少需要 ${result.requiredFoodDays} 天完整饮食记录和 ${result.requiredWeightDays} 天称重记录。`;
  const reasons = {
    "food-coverage": copy.food,
    "weight-coverage": copy.weight,
    "workout-coverage": en ? `${result.missingTrainingDays} days have missing workout data. ${copy.workouts}` :
      `有 ${result.missingTrainingDays} 天训练资料未齐。${copy.workouts}`,
    "invalid-estimate": copy.invalid,
  };

  async function apply() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try { await confirm(pending); setPending(null); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <section className="card padded form-stack calibration-card">
    <CardHead title={copy.title} icon="pulse">
      <div className="segments compact" role="group" aria-label={copy.window}>
        {windows.map((window) => <button type="button" key={window} aria-pressed={window === days}
          onClick={() => setDays(window)}>{window} {t("天")}</button>)}
      </div>
    </CardHead>
    <p className="fine">{example && (en ? "Fictional calibration example · " : "模拟校准示例 · ")}{result.start} – {result.end}</p>
    <dl className="calibration-evidence">
      {evidence.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <details className="analytics-food-sources">
      <summary>{en ? "How calibration works" : "校准计算口径"}</summary>
      <p className="fine">{copy.method}</p>
      <p className="fine">{en ? `Full step records: ${result.completeStepDays}/${days} days. ` : `全天步数覆盖 ${result.completeStepDays}/${days} 天。`}
        {result.walkingAdjustment === undefined
          ? (en ? "With incomplete step coverage, walking stays in the measured baseline." : "步数覆盖不足时，步行保留在校准的基础消耗中。")
          : (en ? `The baseline excludes ${kcal(result.walkingAdjustment)} per day of separately estimated walking.`
            : `基础消耗扣除可单独估算的日均步行消耗 ${kcal(result.walkingAdjustment)}。`)}</p>
    </details>
    {result.reason && <p className="fine">{reasons[result.reason]}
      {(result.reason === "food-coverage" || result.reason === "weight-coverage") && ` ${minimum}`}</p>}
    {active && <p className="fine">{en ? `Active since ${active.fromDay}` : `${active.fromDay} 起使用`}
      {` · ${copy.baseline} ${kcal(active.baseline)}`}</p>}
    {result.suggestion && <div><Button icon="check" disabled={alreadyApplied}
      onClick={() => { setError(""); setPending(result); }}>{alreadyApplied ? copy.applied : copy.review}</Button></div>}
    {pending && candidate && <Modal title={copy.review} close={() => { if (!busy) setPending(null); }} footer={
      <><Button disabled={busy} onClick={() => setPending(null)}>{t(example ? "关闭" : "取消")}</Button>
        {!example && <Button variant="primary" disabled={busy} onClick={apply}>{busy ? t("正在保存…") : copy.confirm}</Button>}</>
    }>
      <p className="fine">{pending.start} – {pending.end} · {copy.tdee} {kcal(candidate.tdee)}</p>
      <dl className="calibration-evidence">
        <div><dt>{copy.baseline}</dt><dd>{kcal(current?.energy?.baseline ?? null)} → {kcal(candidate.baseline)}</dd></div>
        <div><dt>{copy.todayIntake}</dt><dd>{range(current?.intakeRange ?? null)} → {range(newIntake)}</dd></div>
      </dl>
      <p className="fine">{t("蛋白质")} {number.format(profile.protein)} g / {t("天")} · {example ? (en ? "Example values" : "以上为示例") : copy.effective}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
  </section>;
}
