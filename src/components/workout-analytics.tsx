"use client";

import { useMemo, useState } from "react";
import { shiftDay } from "../lib/dates";
import { MUSCLE_LABELS, type LogRow } from "../lib/model";
import { number } from "../lib/nutrition";
import { workoutAnalytics } from "../lib/workout-analytics";
import { AnalyticsPlot, AnalyticsSelect } from "./analytics-plot";
import { useLanguage } from "./language";

export function WorkoutAnalytics({ rows, today }: { rows: LogRow<"workout">[]; today: string }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<"week" | 7 | 30>("week");
  const stats = useMemo(() => workoutAnalytics(rows, today, range), [rows, today, range]);
  const unit = en ? "min" : "分钟";
  const current = stats.buckets.at(-1)!;
  return <div className="analytics-group workout-analytics">
    <h3>{en ? "Workout time by week" : "每周运动时长"}</h3>
    <div className="analytics-stats">
      <div><span>{en ? "Logged minutes this week" : "本周已记时长"}</span><strong>{current.timed ? `${number.format(current.minutes.reduce((a, b) => a + b, 0))} ${unit}` : "—"}</strong></div>
      <div><span>{en ? "Active days · 7 / 30 days" : "运动天数 · 近 7 / 30 天"}</span><strong>{stats.week} / {stats.month}</strong></div>
    </div>
    <AnalyticsPlot kind="stack" label={en ? "Weekly workout duration" : "每周运动时长"} unit={unit}
      series={[{ label: t("力量训练"), color: "var(--accent)" }, { label: t("篮球"), color: "var(--amber)" },
        { label: en ? "Other cardio" : "其他有氧", color: "var(--good)" }]}
      points={stats.buckets.map((week) => ({ day: week.day, label: `${week.day} – ${week.day === current.day ? today : shiftDay(week.day, 6)}`,
        values: week.timed ? week.minutes : [null, null, null], details: [
          week.timed ? `${en ? "Total" : "合计"} ${number.format(week.minutes.reduce((a, b) => a + b, 0))} ${unit}` : "",
          week.untimed ? (en ? `${week.untimed} sessions have no duration` : `${week.untimed} 次未填时长`) : "",
        ].filter(Boolean).join(" · ") }))}/>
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
