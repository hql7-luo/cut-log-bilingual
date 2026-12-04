"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState, type ReactNode } from "react";
import { nutritionSummary, nutritionTrend } from "../lib/analytics";
import { flexibleMeals } from "../lib/flexible-meals";
import { MEAL_LABELS } from "../lib/model";
import type { Nutrition, Profile, Row } from "../lib/model";
import { number } from "../lib/nutrition";
import { AnalyticsPlot, AnalyticsSelect, type PlotPoint } from "./analytics-plot";
import { useLanguage } from "./language";
import { CardHead } from "./ui";

export function NutritionAnalytics({ records, profile, day, today, steps, flexible }: { flexible?: ReactNode; records: Row[]; profile: Profile; day: string; today: string; steps: StepIndex }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [metric, setMetric] = useState<keyof Nutrition>("kcal");
  const { days, foods } = useMemo(() => nutritionTrend(records, profile, day, today, range, steps), [records, profile, day, today, range, steps]);
  const stats = nutritionSummary(days, metric, today);
  const unit = metric === "kcal" ? "kcal" : "g";
  const hasFood = stats.recorded > 0;
  const tags = useMemo(() => flexibleMeals(records, today), [records, today]);
  const source = (isAuto: boolean) => isAuto ? (en ? "Possible · automatic" : "可能 · 自动识别") : (en ? "Manually confirmed" : "人工确认");
  const targets = days.map((date): PlotPoint => {
    const meals = tags.filter(({ day }) => day === date.day);
    const marker = meals.some(({ source }) => source === "manual") ? "manual" : meals.length ? "automatic" : undefined;
    return { day: date.day, marker: date.nutritionIntake ? marker : undefined, values: [date.nutritionIntake?.[metric] ?? null, date.nutritionTarget?.[metric] ?? null],
    details: [
      ...meals.map((meal) => `${t(MEAL_LABELS[meal.meal])} · ${meal.kcal === null ? "—" : Math.round(meal.kcal) + " kcal"} · ${source(meal.source === "automatic")}`),
      date.nutritionIntake && (!date.foodComplete || date.day === today) ? (en ? "Partial-day log" : "当天记录可能未齐") : "",
      date.nutritionTarget ? date.targetSaved ? (en ? "Saved daily target" : "当日保存目标")
        : date.day === today ? (en ? "Current target" : "当前目标") : (en ? "Retrospective estimate" : "回算目标") : "",
    ].filter(Boolean).join(" · ") };
  });
  const rankings = [
    { title: en ? "Most frequent" : "近期常吃", key: "frequency", unit: en ? "days" : "天" },
    { title: en ? "Top calorie sources" : "主要热量来源", key: "kcal", unit: "kcal" },
    { title: en ? "Top protein sources" : "主要蛋白质来源", key: "protein", unit: "g" },
  ] as const;
  const metricLabel = t({ kcal: "热量", protein: "蛋白质", carbs: "碳水", fat: "脂肪" }[metric]);
  return <section className="card padded analytics-card">
    <CardHead title={en ? "Nutrition trends" : "营养趋势"} icon="chart"/>
    {flexible}
    <div className="analytics-controls">
      <AnalyticsSelect value={range} onChange={setRange} label={en ? "Period" : "范围"} options={[[7, en ? "7 days" : "7 天"], [30, en ? "30 days" : "30 天"], [90, en ? "90 days" : "90 天"]]}/>
      <AnalyticsSelect value={metric} onChange={setMetric} label={en ? "Nutrient" : "指标"} options={[[ "kcal", t("热量")], ["protein", t("蛋白质")], ["carbs", t("碳水")], ["fat", t("脂肪")]]}/>
    </div>
    <div className="analytics-stats">
      <div><span>{en ? "Logged daily average" : "已记录日均摄入"}</span><strong>{stats.average === null ? "—" : `${number.format(stats.average)} ${unit}`}</strong></div>
      <div><span>{en ? "Days with intake" : "摄入记录覆盖"}</span><strong>{stats.recorded}/{range}</strong></div>
      <div><span>{en ? "Target met · complete days" : "目标达成 · 记全的日期"}</span><strong>{stats.complete ? `${stats.met}/${stats.complete}` : "—"}</strong></div>
    </div>
    {hasFood ? <AnalyticsPlot points={targets} unit={unit} label={metricLabel} zero series={[
      { label: en ? "Logged intake" : "实际记录", color: metric === "kcal" ? "var(--accent)" : `var(--nutrition-${metric})` },
      { label: en ? "Daily target" : "每日目标", color: "var(--muted)", dashed: true },
    ]}/> : <p className="analytics-empty">{en ? "Add a food entry to see intake against your targets." : "添加饮食记录后即可比较实际摄入与目标。"}</p>}
    {tags.length > 0 && <p className="fine flexible-legend">
      <i className="flexible-dot" aria-hidden="true"/> {en ? "Flexible Meal · confirmed" : "放纵餐 · 人工确认"}
      <i className="flexible-dot" data-source="automatic" aria-hidden="true"/> {en ? "Possible · automatic" : "可能的放纵餐 · 自动识别"}
    </p>}
    <details className="analytics-food-sources">
      <summary>{en ? "How targets are compared" : "目标对比口径"}</summary>
      <p className="fine">{en ? "Saved targets take priority. Other historical targets are estimates. Only completed past days count: calories at or below target, protein at or above, carbs and fat within ±10%."
        : "优先使用当天保存的目标，其他历史目标为回算。达成率仅统计记全的过去日期：热量不超目标，蛋白质达标，碳水和脂肪在目标 ±10% 内。"}</p>
    </details>
    <details className="analytics-food-sources">
      <summary>{en ? "Food sources" : "饮食来源"}</summary>
      <div className="analytics-breakdown">{rankings.map(({ title, key, unit }) => {
        const ranked = [...foods].filter((food) => (food[key] ?? 0) > 0).sort((a, b) => b[key]! - a[key]!).slice(0, 4);
        return <div key={key}><h3>{title}</h3>{ranked.length ? <ul>{ranked.map((food) => <li key={food.name}>
          <span>{t(food.name)}</span><strong>{number.format(food[key]!)} {unit}</strong>
        </li>)}</ul> : <p className="fine">{en ? "No entries yet" : "暂无可统计记录"}</p>}</div>;
      })}</div>
    </details>
  </section>;
}
