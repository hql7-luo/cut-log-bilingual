import { hourLA, shiftDay, todayLA } from "./dates.ts";
import { eventsInRange } from "./health-events.ts";
import { recordsOf, type Profile, type Row } from "./model.ts";
import { primarySleepSession, sleepDuration, sleepTrend, type Night } from "./sleep.ts";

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
  // A manually extended total can include another sleep bout outside the original time window.
  const includesAdditionalSleep = asleep !== null && elapsed > 0 && asleep > elapsed + 2;
  const bed = valid(night.in_bed_minutes ?? primarySleepSession(night)?.in_bed_minutes);
  // Only measured time in bed is a denominator for efficiency. Long unexplained gaps may contain separate sleep sessions.
  const sleep_efficiency = asleep !== null && bed !== null && bed > 0 && asleep <= bed + 2 ?
    Math.min(100, asleep / bed * 100) : null;
  const unaccounted = asleep === null ? null : elapsed - asleep - (awake ?? 0);
  const onset_to_wake_share = asleep !== null && elapsed > 0 && unaccounted !== null && unaccounted >= -2
    && unaccounted <= 45 ? Math.min(100, asleep / elapsed * 100) : null;
  return { asleep, minutes, awake, unclassified, drawing, discrepancy, incompatible, rounding, sleep_efficiency,
    onset_to_wake_share, includesAdditionalSleep,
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
  floor: number, relative: number, direction: 1 | -1 | 0) {
  const before = summarize(baseline.map(read));
  const next = summarize(recent.map(read));
  const center = before.count >= 7 ? before.median : null;
  const threshold = center === null ? null : Math.max(floor, center * relative,
    middle(before.known.map((value) => Math.abs(value - center))) * 1.5);
  const delta = center !== null && next.median !== null ? next.median - center : null;
  const sign = delta !== null && delta < 0 ? -1 : 1;
  const changed = center !== null && threshold !== null && next.count >= 4 && delta !== null &&
    (direction === 0 || direction === sign) && delta * sign >= threshold &&
    next.known.filter((value) => (value - center) * sign >= threshold).length >= 3;
  return { baseline: center, baseline_nights: before.count, recent: next.median, recent_nights: next.count,
    changed, direction: changed ? (sign === -1 ? "lower" as const : "higher" as const) : null };

}

export type SleepFinding = "short-night" | "short-week" | "rem-lower" | "rem-higher" | "deep-lower" | "deep-higher" | "core-lower" | "core-higher" | "continuity" | "bedtime" | "wake-time" | "vitals" | "steady" | "limited";

export function sleepQuality(nights: Night[], profile: Profile, rows: Row[], day: string) {
  const week = sleepTrend(nights, day, 7, rows);
  const month = sleepTrend(nights, day, 30, rows);
  const recent = week.slots.flatMap(({ night }) => night ? [night] : []);
  const baseline = month.slots.slice(0, -7).flatMap(({ night }) => night ? [night] : []);
  const prior = sleepTrend(baseline, shiftDay(day, -7), 23);
  const night = week.slots.at(-1)?.night;
  const phases = night ? sleepStages(night) : null;
  const dailySleep = week.slots.at(-1)?.sleep;
  const goal = valid(profile.sleepGoalMinutes) || 420;
  const total = comparison(baseline, recent, (n) => valid(n.asleep_minutes), 30, .07, 0);
  const stages = (stage: Stage, minutesFloor: number, shareFloor: number) => {
    const minutes = comparison(baseline, recent, (n) => {
      const phase = sleepStages(n);
      return phase.incompatible ? null : phase.minutes[stage];
    }, minutesFloor, .15, 0);
    // Compare shares only on nights with a usable stage breakdown to reduce device coverage bias.
    const share = comparison(baseline, recent, (n) => {
      const phase = sleepStages(n);
      return phase.unclassified !== null && phase.asleep && phase.unclassified <= Math.max(2, phase.asleep * .05) &&
        SLEEP_STAGES.every((key) => phase.share[key] !== null) ? phase.share[stage] : null;
    }, shareFloor, .12, 0);
    const interpretation: "composition" | "duration" | "minutes_only" | null = share.changed ? "composition" : minutes.changed &&
      minutes.direction === total.direction && share.baseline !== null && share.recent_nights >= 4 ? "duration" :
      minutes.changed ? "minutes_only" : null;
    return { ...minutes, share, interpretation };
  };
  const core = stages("core", 28, 6);
  const deep = stages("deep", 15, 4);
  const rem = stages("rem", 18, 4);
  const awake = comparison(baseline, recent, (n) => valid(n.awake_minutes), 12, .35, 1);
  const efficiency = comparison(baseline, recent, (n) => sleepStages(n).sleep_efficiency, 5, .05, -1);
  const asleepShare = comparison(baseline, recent, (n) => sleepStages(n).onset_to_wake_share, 5, .05, -1);
  const heart = comparison(baseline, recent, (n) => valid(n.resting_hr) || null, 4, .06, 1);
  const hrv = comparison(baseline, recent, (n) => valid(n.hrv_ms) || null, 6, .16, -1);
  const timing = ("bedtime wake".split(" ") as ("bedtime" | "wake")[]).flatMap((key) => {
    const spread = week[key]?.spread;
    const priorSpread = prior[key]?.spread;
    return recent.length >= 4 && baseline.length >= 7 && spread !== undefined && priorSpread !== undefined && spread >= priorSpread + 60
      ? [{ key, change: spread - priorSpread }] : [];
  }).sort((a, b) => b.change - a.change);
  const contextStart = shiftDay(day, -6);
  const sessions = recordsOf(rows, "workout").filter(({ payload }) => payload.day >= contextStart && payload.day <= day &&
    ((typeof payload.minutes === "number" && payload.minutes >= 30) || payload.intensity === "vigorous"));
  const events = [...new Set(eventsInRange(rows, contextStart, day).map(({ payload }) => payload.category))];
  const recoveryConcern = (heart.changed && hrv.changed) || (awake.changed && (efficiency.changed || asleepShare.changed));
  const findings: SleepFinding[] = [];
  if (dailySleep?.mainMinutes != null && dailySleep.mainMinutes <= goal - 45) findings.push("short-night");
  else if (week.count >= 4 && week.average !== null && week.average <= goal - 30) findings.push("short-week");
  if (heart.changed && hrv.changed) findings.push("vitals");
  if (awake.changed || efficiency.changed) findings.push("continuity");
  for (const { key } of timing) findings.push(key === "bedtime" ? "bedtime" : "wake-time");
  const measures = { total, core, deep, rem, awake, efficiency, asleepShare, heart, hrv };
  const changes = SLEEP_STAGES.filter((stage) => measures[stage].interpretation === "composition").sort((a, b) =>
    Math.abs(measures[b].share.recent! - measures[b].share.baseline!) - Math.abs(measures[a].share.recent! - measures[a].share.baseline!));
  const primaryChange = changes.find((stage) => measures[stage].direction !== null &&
    measures[stage].direction === measures[stage].share.direction) ?? changes[0];
  if (primaryChange) findings.push(`${primaryChange}-${measures[primaryChange].share.direction!}`);
  if (!findings.length) findings.push(week.count >= 4 && baseline.length >= 7 && week.average !== null && week.average >= goal - 30 ? "steady" : "limited");
  return { date: day, night_recorded: Boolean(night), last_recorded_date: month.slots.findLast((slot) => slot.night)?.day ?? null, goal_minutes: goal, phases,
    windows: [{ days: 7, nights: week.count, average_minutes: week.average, bedtime: week.bedtime, wake: week.wake },
      { days: 30, nights: month.count, average_minutes: month.average, bedtime: month.bedtime, wake: month.wake }],
    baseline_nights: baseline.length, measures, daily_sleep: dailySleep,
    context: { loaded_sessions_7_days: sessions.length, events }, findings: findings.slice(0, 3), recoveryConcern };
}

export const sleepFindingCopy: Record<SleepFinding, readonly [string, string]> = {
  "short-night": ["昨晚明显低于个人睡眠目标，今晚优先留足睡眠时间。", "Last night was well below your goal. Leave more time for sleep tonight."],
  "short-week": ["近一周平均睡眠低于个人目标，优先留出稳定的睡眠窗口。", "Average sleep this week was below your goal. Protect a consistent sleep window."],
  "rem-lower": ["近一周 REM 占比持续低于个人基线，继续观察几晚。", "Estimated REM share has been below your baseline on several nights."],
  "rem-higher": ["近一周 REM 占比持续高于个人基线。", "Estimated REM share has been above your baseline on several nights."],
  "deep-lower": ["近一周深睡占比持续低于个人基线。", "Estimated deep sleep share has been below your baseline on several nights."],
  "deep-higher": ["近一周深睡占比持续高于个人基线。", "Estimated deep sleep share has been above your baseline on several nights."],
  "core-lower": ["近一周核心睡眠占比持续低于个人基线。", "Estimated core sleep share has been below your baseline on several nights."],
  "core-higher": ["近一周核心睡眠占比持续高于个人基线。", "Estimated core sleep share has been above your baseline on several nights."],
  continuity: ["近期清醒时间增加或区间睡眠占比下降，睡眠可能更容易中断。", "More awake time or a lower asleep share suggests less continuous sleep."],
  bedtime: ["近期入睡时间波动增大。", "Bedtime varied more than usual."],
  "wake-time": ["近期起床时间波动增大。", "Wake time varied more than usual."],
  vitals: ["近期静息心率偏高且 HRV 偏低，结合身体感受和训练负荷观察恢复。", "Resting heart rate was higher and HRV lower than usual. Consider how you feel and your recent training load."],
  steady: ["近期睡眠时长接近个人目标，可用指标未见持续偏离。", "Recent sleep was close to your goal, with no sustained change in the available readings."],
  limited: ["目前记录不足以判断睡眠质量趋势。", "There are too few readings for a sleep-quality trend."],
};

// Both the website and Connector use the same date, evidence and local-time rules.
export function sleepGuidance(quality: ReturnType<typeof sleepQuality>, trainingToday: boolean, now: Date) {
  const current = quality.date === todayLA(now);
  const nap = current && hourLA(now) >= 6 && hourLA(now) < 15;
  const measure = quality.measures;
  const minutes = (n: number, en: boolean) => sleepDuration(Math.round(n), en);
  return quality.findings.map((code) => {
    const [defaultZh, defaultEn] = sleepFindingCopy[code];
    let zh = defaultZh;
    let en = defaultEn;
    let actionZh = "";
    let actionEn = "";
    if (code === "short-night" || code === "short-week") {
      const daily = code === "short-night";
      const logged = daily ? quality.daily_sleep?.mainMinutes : quality.windows[0].average_minutes;
      if (logged != null) {
        const zhDiff = minutes(quality.goal_minutes - logged, false);
        const enDiff = minutes(quality.goal_minutes - logged, true);
        zh = `${daily ? quality.phases?.includesAdditionalSleep ? "当天合计睡眠" : current ? "昨晚" : "这晚" : "近一周平均"}比个人睡眠目标少约 ${zhDiff}。`;
        en = `${daily ? quality.phases?.includesAdditionalSleep ? "Total recorded sleep was" : current ? "Last night was" : "This night was" : "The 7-day average was"} about ${enDiff} below your sleep goal.`;
      }
      actionZh = current ? "今晚提前 30–60 分钟准备睡觉。" : "下一晚可以提前 30–60 分钟准备睡觉。";
      actionEn = current ? "Start winding down 30–60 minutes earlier tonight." : "Start winding down 30–60 minutes earlier the next night.";
      if (nap && !quality.daily_sleep?.extraMinutes) {
        actionZh += " 如果白天明显困倦，可以在下午 3 点前小睡 15–20 分钟。";
        actionEn += " If you feel very sleepy, consider a 15–20 minute nap before 3 p.m.";
      }
      if (current && quality.daily_sleep?.extraMinutes) {
        actionZh += ` 今天已补觉 ${minutes(quality.daily_sleep.extraMinutes, false)}，今晚保持原定作息。`;
        actionEn += ` You already logged ${minutes(quality.daily_sleep.extraMinutes, true)} of additional sleep today. Keep your usual schedule tonight.`;
      }
      if (current && trainingToday) {
        actionZh += " 今天已训练，接下来优先吃够、补水和休息。";
        actionEn += " After today's workout, prioritize a meal, fluids and rest.";
      }
    } else if (code === "continuity") {
      if (measure.awake.changed && measure.awake.recent !== null && measure.awake.baseline !== null) {
        const delta = measure.awake.recent - measure.awake.baseline;
        zh = `近一周多晚的已记录清醒时间比平时多，中位数增加约 ${minutes(delta, false)}。`;
        en = `Recorded awake time increased on several nights, with a median rise of about ${minutes(delta, true)}.`;
      } else {
        zh = "近期有实际卧床记录的几晚，睡眠效率比个人基线低。";
        en = "On several nights with measured time in bed, sleep efficiency was below your baseline.";
      }
      actionZh = "可以回看晚间咖啡因、饮酒或压力是否有变化。";
      actionEn = "Check whether evening caffeine, alcohol or stress changed.";
    } else if (code === "bedtime" || code === "wake-time") {
      const bedtime = code === "bedtime";
      const spread = quality.windows[0][bedtime ? "bedtime" : "wake"]?.spread;
      if (spread != null) {
        zh = `近一周的${bedtime ? "入睡" : "起床"}时间相差最多约 ${minutes(spread, false)}。`;
        en = `${bedtime ? "Bedtimes" : "Wake times"} this week spanned about ${minutes(spread, true)}.`;
      }
      actionZh = bedtime ? "未来几晚可以在相近时间开始睡前准备。" : "未来几天尽量在相近时间起床。";
      actionEn = bedtime ? "Start winding down around the same time over the next few evenings." : "Aim to wake around the same time over the next few days.";
    } else if (code === "vitals") {
      actionZh = current && trainingToday ? "今天的训练已完成，接下来留出恢复时间。" :
        "如果下次训练前仍明显疲劳，可降低强度，工作组留几次余力。";
      actionEn = current && trainingToday ? "After today's workout, leave time to recover." :
        "If you're still noticeably fatigued before your next workout, ease off and leave a few reps in reserve.";
    } else if (code.includes("-lower") || code.includes("-higher")) {
      const stage = code.split("-")[0] as Stage;
      const share = measure[stage].share;
      const label = { core: ["核心睡眠", "core sleep"], deep: ["深睡", "deep sleep"], rem: ["REM", "REM"] }[stage];
      if (share.recent !== null && share.baseline !== null) {
        const delta = Math.abs(Math.round(share.recent - share.baseline));
        zh = `近一周的${label[0]}占比多晚${share.direction === "lower" ? "低于" : "高于"}平时，中位数相差约 ${delta} 个百分点。`;
        en = `Estimated ${label[1]} share changed on several nights, by about ${delta} percentage points at the median.`;
      }
      actionZh = "继续看几晚的趋势，结合白天的精神和训练感受。";
      actionEn = "Watch the next few nights alongside how you feel during the day and at training.";
    }
    return { code, finding_zh: zh, finding_en: en, action_zh: actionZh, action_en: actionEn,
      zh: [zh, actionZh].filter(Boolean).join(" "), en: [en, actionEn].filter(Boolean).join(" ") };
  });
}
