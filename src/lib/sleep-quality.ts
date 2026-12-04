import { shiftDay } from "./dates.ts";
import { eventsInRange } from "./health-events.ts";
import { recordsOf, type Profile, type Row } from "./model.ts";
import { sleepTrend, type Night } from "./sleep.ts";

export const SLEEP_STAGES = ["core", "deep", "rem"] as const;
type Stage = typeof SLEEP_STAGES[number];

const valid = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;

// Reconcile rounded source totals for drawing only. Preserve every reported measurement.
export function sleepStages(night: Night) {
  const asleep = valid(night.asleep_minutes);
  const minutes = { core: valid(night.core_minutes), deep: valid(night.deep_minutes), rem: valid(night.rem_minutes) };
  const awake = valid(night.awake_minutes);
  const classified = Object.values(minutes).reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const discrepancy = asleep === null ? null : asleep - classified;
  const incompatible = discrepancy !== null && discrepancy < -2;
  const rounding = discrepancy !== null && discrepancy !== 0 && Math.abs(discrepancy) <= 2 &&
    Object.values(minutes).every((value) => value !== null);
  const unclassified = asleep === null ? null : incompatible ? asleep : Math.max(0, discrepancy ?? 0);
  const drawing = Object.fromEntries(SLEEP_STAGES.map((stage) => [stage,
    incompatible ? 0 : (minutes[stage] ?? 0) * (discrepancy !== null && discrepancy < 0 && classified > 0 ? asleep! / classified : 1),
  ])) as Record<Stage, number>;
  const elapsed = (Date.parse(night.end_at) - Date.parse(night.start_at)) / 60_000;
  const efficiency = asleep !== null && elapsed > 0 && asleep <= elapsed + 2 ? Math.min(100, asleep / elapsed * 100) : null;
  return { asleep, minutes, awake, unclassified, drawing, discrepancy, incompatible, rounding, efficiency,
    share: Object.fromEntries(SLEEP_STAGES.map((stage) => [stage,
      asleep && !incompatible && minutes[stage] !== null ? minutes[stage]! / asleep * 100 : null,
    ])) as Record<Stage, number | null> };
}

function middle(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[index] : (sorted[index - 1] + sorted[index]) / 2;
}

function summarize(values: (number | null)[]) {
  const known = values.filter((value): value is number => value !== null);
  return { known, count: known.length, median: known.length ? middle(known) : null };
}

// Require several readings in both periods. These are product trend filters, not clinical cutoffs.
function comparison(baseline: Night[], recent: Night[], read: (night: Night) => number | null,
  floor: number, relative: number, direction: 1 | -1) {
  const before = summarize(baseline.map(read));
  const next = summarize(recent.map(read));
  const center = before.count >= 7 ? before.median : null;
  const threshold = center === null ? null : Math.max(floor, center * relative,
    middle(before.known.map((value) => Math.abs(value - center))) * 1.5);
  const changed = center !== null && threshold !== null && next.count >= 4 &&
    next.known.filter((value) => (value - center) * direction >= threshold).length >= 3 &&
    next.median !== null && (next.median - center) * direction >= threshold;
  return { baseline: center, baseline_nights: before.count, recent: next.median, recent_nights: next.count, changed };
}

export type SleepFinding = "short-night" | "short-week" | "rem-lower" | "continuity" | "timing" | "vitals" | "steady" | "limited";

export function sleepQuality(nights: Night[], profile: Profile, rows: Row[], day: string) {
  const week = sleepTrend(nights, day, 7);
  const month = sleepTrend(nights, day, 30);
  const recent = week.slots.flatMap(({ night }) => night ? [night] : []);
  const baseline = month.slots.slice(0, -7).flatMap(({ night }) => night ? [night] : []);
  const prior = sleepTrend(baseline, shiftDay(day, -7), 23);
  const night = week.slots.at(-1)?.night;
  const phases = night ? sleepStages(night) : null;
  const goal = valid(profile.sleepGoalMinutes) || 420;
  const remRead = (entry: Night) => {
    const stages = sleepStages(entry);
    return stages.incompatible ? null : stages.minutes.rem;
  };
  const rem = comparison(baseline, recent, remRead, 20, .18, -1);
  const deep = comparison(baseline, recent, (n) => sleepStages(n).incompatible ? null : valid(n.deep_minutes), 18, .18, -1);
  const core = comparison(baseline, recent, (n) => sleepStages(n).incompatible ? null : valid(n.core_minutes), 28, .18, -1);
  const awake = comparison(baseline, recent, (n) => valid(n.awake_minutes), 12, .35, 1);
  const efficiency = comparison(baseline, recent, (n) => sleepStages(n).efficiency, 5, .05, -1);
  const heart = comparison(baseline, recent, (n) => valid(n.resting_hr) || null, 4, .06, 1);
  const hrv = comparison(baseline, recent, (n) => valid(n.hrv_ms) || null, 6, .16, -1);
  const regularity = recent.length >= 4 && baseline.length >= 7 && (
    (week.bedtime?.spread ?? 0) >= (prior.bedtime?.spread ?? 0) + 60 ||
    (week.wake?.spread ?? 0) >= (prior.wake?.spread ?? 0) + 60);
  const contextStart = shiftDay(day, -6);
  const sessions = recordsOf(rows, "workout").filter(({ payload }) => payload.day >= contextStart && payload.day <= day &&
    ((typeof payload.minutes === "number" && payload.minutes >= 30) || payload.intensity === "vigorous"));
  const events = [...new Set(eventsInRange(rows, contextStart, day).map(({ payload }) => payload.category))];
  const recoveryConcern = (heart.changed && hrv.changed) || (awake.changed && efficiency.changed);
  const findings: SleepFinding[] = [];
  if (phases?.asleep != null && phases.asleep <= goal - 45) findings.push("short-night");
  else if (week.count >= 4 && week.average !== null && week.average <= goal - 30) findings.push("short-week");
  if (heart.changed && hrv.changed) findings.push("vitals");
  if (awake.changed || efficiency.changed) findings.push("continuity");
  if (rem.changed) findings.push("rem-lower");
  if (regularity) findings.push("timing");
  if (!findings.length) findings.push(week.count >= 4 && baseline.length >= 7 && week.average !== null && week.average >= goal - 30 ? "steady" : "limited");
  return { date: day, night_recorded: Boolean(night), last_recorded_date: month.slots.findLast((slot) => slot.night)?.day ?? null, goal_minutes: goal, phases,
    windows: [{ days: 7, nights: week.count, average_minutes: week.average, bedtime: week.bedtime, wake: week.wake },
      { days: 30, nights: month.count, average_minutes: month.average, bedtime: month.bedtime, wake: month.wake }],
    baseline_nights: baseline.length, measures: { core, deep, rem, awake, efficiency, heart, hrv },
    context: { loaded_sessions_7_days: sessions.length, events }, findings: findings.slice(0, 3), recoveryConcern };
}

export const sleepFindingCopy: Record<SleepFinding, readonly [string, string]> = {
  "short-night": ["昨晚明显低于个人睡眠目标，今晚优先留足睡眠时间。", "Last night was well below your goal. Leave more time for sleep tonight."],
  "short-week": ["近一周平均睡眠低于个人目标，优先留出稳定的睡眠窗口。", "Average sleep this week was below your goal. Protect a consistent sleep window."],
  "rem-lower": ["近一周多晚 REM 估算低于个人基线，继续观察趋势。", "Estimated REM has been below your baseline on several nights. Follow the trend."],
  continuity: ["近期清醒时间增加或区间睡眠占比下降，睡眠可能更容易中断。", "More awake time or a lower asleep share suggests less continuous sleep."],
  timing: ["近一周入睡或起床时间波动增大，可以优先稳定起床时间。", "Bedtime or wake time varied more this week. A consistent wake time may help."],
  vitals: ["近期静息心率偏高且 HRV 偏低，结合身体感受和训练负荷观察恢复。", "Resting heart rate was higher and HRV lower than usual. Consider how you feel and your recent training load."],
  steady: ["近期睡眠时长接近个人目标，可用指标未见持续偏离。", "Recent sleep was close to your goal, with no sustained change in the available readings."],
  limited: ["目前记录不足以判断睡眠质量趋势。", "There are too few readings for a sleep-quality trend."],
};
