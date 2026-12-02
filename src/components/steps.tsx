"use client";

import { useState } from "react";
import { shiftDay, TZ } from "../lib/dates";
import { effectiveSteps, stepHistory, type StepDay } from "../lib/steps";
import { useStepHistory } from "../lib/use-sleep";
import { AnalyticsPlot } from "./analytics-plot";
import { useLanguage } from "./language";

export function stepOrigin(row: StepDay, language: "zh" | "en") {
  if (row.override_steps !== null) return language === "en" ? "Manual correction" : "人工修正";
  if (!row.is_final) return language === "en" ? "Apple Health · partial day" : "Apple 健康 · 当天截至同步时";
  return language === "en" ? "Apple Health · full day" : "Apple 健康 · 全天";
}

export function StepsPanel({ auth, today, examples }: {
  auth: Parameters<typeof useStepHistory>[0]; today: string; examples: boolean;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const { rows, status } = useStepHistory(auth, today, shiftDay(today, 1 - range), today, expanded, examples);
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 0 });
  const chart = expanded ? stepHistory(rows, today, range) : null;
  const receipt = rows.reduce((latest, row) => row.received_at > latest ? row.received_at : latest, "");
  const stamp = receipt ? new Intl.DateTimeFormat(language, { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(receipt)) : null;
  return <details className="card padded feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Daily steps" : "每日步数"}</summary>
    {chart && <div className="analytics-group">
      <div className="segments compact" role="group" aria-label={en ? "Step history range" : "步数范围"}>
        {([7, 30, 90] as const).map((value) => <button type="button" key={value} aria-pressed={range === value}
          onClick={() => setRange(value)}>{en ? `${value} days` : `${value} 天`}</button>)}
      </div>
      {status !== "ready" ? <p className="fine" role="status">{status === "loading" ? (en ? "Reading step history…" : "正在读取步数…")
        : status === "signedOut" ? (en ? "Sign in to see synced steps." : "登录后查看同步的步数。")
          : (en ? "Step history is currently unavailable." : "暂无法读取步数。")}</p> : <>
        <p className="fine">{en ? `Average ${chart.average === null ? "—" : format.format(chart.average)} steps · ${chart.recorded}/${range} days recorded`
          : `平均 ${chart.average === null ? "—" : format.format(chart.average)} 步 · 有记录 ${chart.recorded}/${range} 天`}</p>
        <AnalyticsPlot points={chart.slots.map(({ day, record }) => ({ day, values: [record ? effectiveSteps(record) : null],
          state: record ? undefined : "missing", details: record ? stepOrigin(record, language) : en ? "No step record" : "未记录步数" }))}
          series={[{ label: en ? "Steps" : "步数", color: "var(--accent)" }]} kind="bars" unit={en ? "steps" : "步"}
          showLegend={false} label={en ? "Daily steps" : "每日步数"} />
        <p className="fine">{en ? "Average uses full days. Steps are shown for reference." : "平均值基于全天记录。步数仅作活动参考。"}
          {stamp && (en ? ` Latest update ${stamp} PT.` : ` 最近更新（太平洋时间）${stamp}。`)}</p>
      </>}
    </div>}
  </details>;
}
