"use client";

import { useMemo, useState } from "react";
import { dateRangeLabel, dateTitle, shiftDay, weekStart } from "../lib/dates";
import { MUSCLE_LABELS, type LogRow } from "../lib/model";
import { formatWorkoutDuration, workoutAnalytics, workoutDurationTicks } from "../lib/workout-analytics";
import { AnalyticsPlot, AnalyticsSelect, type PlotPoint } from "./analytics-plot";
import { useLanguage } from "./language";
import { IconButton } from "./ui";

const weekdays = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  zh: ["周一", "周二", "周三", "周四", "周五", "周六", "周日"],
};

export function WorkoutAnalytics({ rows, today }: { rows: LogRow<"workout">[]; today: string }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<"week" | 7 | 30>("week");
  const [view, setView] = useState<"day" | "week">("day");
  const [browsingWeek, setBrowsingWeek] = useState<string>();
  const currentStart = weekStart(today);
  const dailyStart = browsingWeek ?? currentStart;
  const stats = useMemo(() => workoutAnalytics(rows, today, range, dailyStart), [rows, today, range, dailyStart]);
  const current = stats.buckets.at(-1)!;
  const dayView = view === "day";
  const thisWeek = en ? "This week" : "本周";
  const format = (value: number, compact?: boolean) => formatWorkoutDuration(value, language, compact);
  const totalMinutes = (minutes: number[]) => minutes.reduce((a, b) => a + b, 0);

  // Carry the day status through to the plot and its interaction details.
  const points = (dayView ? stats.days : stats.buckets).map((bucket, i): PlotPoint => {
    const future = bucket.day > today;
    const state = future ? "future" : bucket.timed ? undefined : "missing";
    const activeWeek = !dayView && bucket.day === currentStart;
    const total = totalMinutes(bucket.minutes);
    const missingDuration = en ? `${bucket.untimed} sessions without duration` : `${bucket.untimed} 次运动未填时长`;
    const weekEnd = activeWeek ? today : shiftDay(bucket.day, 6);
    const muscleLabel = (muscles: (typeof bucket.strength)[number]["muscles"]) =>
      muscles.map((muscle) => t(MUSCLE_LABELS[muscle])).join(en ? " + " : "＋");
    const strengthDetails = bucket.strength.map(({ muscles, accessory, minutes }) => {
      const name = muscleLabel(muscles);
      const label = accessory ? (en ? (name ? `Light ${name.toLowerCase()}` : "Accessory strength") : name ? `轻量${name}` : "辅助力量") :
        (name ? en ? `Strength (${name})` : `力量训练（${name}）` : t("力量训练"));
      return minutes === null ? `${label} · ${en ? "Duration unlogged" : "未填时长"}` : `${label} ${format(minutes)}`;
    });
    const timedMuscles = [...new Set(bucket.strength.flatMap(({ muscles, minutes }) => (minutes ?? 0) > 0 ? muscles : []))];
    return {
      day: bucket.day,
      label: dayView ? dateTitle(bucket.day, language)
        : `${dateRangeLabel(bucket.day, weekEnd, language)}${activeWeek ? ` · ${thisWeek}` : ""}`,
      axisCaption: dayView ? weekdays[language][i] : activeWeek ? thisWeek : undefined,
      values: bucket.timed ? bucket.minutes : [null, null, null],
      state,
      barLabel: dayView ? future ? "○" : bucket.timed ? format(total, true) : "—" : undefined,
      segmentLabel: dayView ? muscleLabel(timedMuscles) : undefined,
      details: future ? en ? "Future date" : "未来日期"
        : [bucket.timed ? `${en ? "Total" : "合计"} ${format(total)}` : "",
          ...strengthDetails,
          bucket.untimed && (!dayView || bucket.untimed > bucket.strength.filter(({ minutes }) => minutes === null).length) ? missingDuration : "",
          !bucket.timed && !bucket.untimed ? en ? "No workouts logged" : "暂无运动记录" : "",
        ].filter(Boolean).join(" · "),
    };
  });
  return <div className="analytics-group workout-analytics">
    <div className="workout-duration-head">
      <h3>{en ? "Workout duration" : "运动时长"}</h3>
      <div className="segments compact" role="group" aria-label={en ? "Workout duration view" : "运动时长视图"}>
        <button type="button" aria-pressed={dayView} onClick={() => setView("day")}>{en ? "By day" : "按日"}</button>
        <button type="button" aria-pressed={!dayView} onClick={() => setView("week")}>{en ? "By week" : "按周"}</button>
      </div>
    </div>
    <div className="analytics-stats">
      <div><span>{en ? "Logged time this week" : "本周已记时长"}</span><strong>{current.timed ? format(totalMinutes(current.minutes)) : "—"}</strong></div>
      <div><span>{en ? "Active days" : "运动天数"}</span>
        <span className="workout-active-days">
          <span>{en ? "Last 7 days: " : "近 7 天："}<strong>{stats.week}{en ? stats.week === 1 ? " day" : " days" : " 天"}</strong></span>
          <span>{en ? "Last 30 days: " : "近 30 天："}<strong>{stats.month}{en ? stats.month === 1 ? " day" : " days" : " 天"}</strong></span>
        </span>
      </div>
    </div>
    {dayView && <div className="workout-period">
      <div className="workout-week-navigation" role="group" aria-label={en ? "Select week" : "选择周"}>
        <IconButton icon="arrow" label={en ? "Previous week" : "上一周"} className="workout-week-back"
          onClick={() => setBrowsingWeek(shiftDay(dailyStart, -7))}/>
        <strong aria-live="polite">{dateRangeLabel(dailyStart, shiftDay(dailyStart, 6), language)}</strong>
        <IconButton icon="arrow" label={en ? "Next week" : "下一周"} disabled={dailyStart >= currentStart}
          onClick={() => setBrowsingWeek(shiftDay(dailyStart, 7))}/>
      </div>
      {dailyStart === currentStart ? <span>{thisWeek}</span> :
        <button type="button" className="text-link" onClick={() => setBrowsingWeek(undefined)}>{en ? "Back to this week" : "返回本周"}</button>}
    </div>}
    <AnalyticsPlot key={dayView ? dailyStart : "weekly"} kind="stack" label={en ? "Workout duration" : "运动时长"} unit=""
      duration={{ format, ticks: workoutDurationTicks }}
      series={[{ label: t("力量训练"), color: "var(--workout-strength)" }, { label: t("篮球"), color: "var(--workout-basketball)" },
        { label: en ? "Other cardio" : "其他有氧", color: "var(--workout-cardio)" }]}
      points={points}/>
    {dayView && <p className="fine workout-duration-key">{en ? "— No duration logged   ○ Future date" : "— 无时长记录　○ 未来日期"}</p>}
    <p className="fine">{en ? "Each logged session contributes its time once. Sessions without a duration still count toward active days."
      : "每次运动的时长只统计一次。未填写时长的记录仍计入有运动的日期。"}</p>
    <details className="analytics-food-sources">
      <summary>{en ? "Muscle group distribution" : "各肌群训练天数"}</summary>
      <AnalyticsSelect value={range} onChange={setRange} label={en ? "Muscle period" : "肌群范围"} options={[
        ["week", en ? "This calendar week" : "本周"], [7, en ? "Last 7 days" : "近 7 天"], [30, en ? "Last 30 days" : "近 30 天"],
      ]}/>
      <div className="muscle-grid">{stats.muscles.map(({ muscle, days }) => <div key={muscle}>
        <span>{t(MUSCLE_LABELS[muscle])}</span><strong>{days} <small>{t("天")}</small></strong>
      </div>)}</div>
    </details>
  </div>;
}
