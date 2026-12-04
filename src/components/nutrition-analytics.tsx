"use client";

import type { StepIndex } from "../lib/steps";
import { useMemo, useState, type ReactNode } from "react";
import { nutritionSummary, nutritionTrend } from "../lib/analytics";
import { flexibleMarker, flexibleMarkerReason, flexibleMeals } from "../lib/flexible-meals";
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
  const { days, foods } = useMemo(() => nutritionTrend(records, profile, day, today, range, steps), [records, profile, day, today, range, steps]);
  const tags = useMemo(() => flexibleMeals(records, today), [records, today]);

  function chart(metric: keyof Nutrition) {
    const stats = nutritionSummary(days, metric, today);
    const unit = metric === "kcal" ? "kcal" : "g";
    const title = {
      kcal: en ? "Calorie intake" : "热量摄入趋势", protein: en ? "Protein intake" : "蛋白质摄入趋势",
      carbs: en ? "Carbohydrate intake" : "碳水摄入趋势", fat: en ? "Fat intake" : "脂肪摄入趋势",
    }[metric];
    const points = days.map((date): PlotPoint => {
      const meals = metric === "kcal" ? tags.filter(({ day }) => day === date.day) : [];
      return { day: date.day, marker: date.nutritionIntake ? flexibleMarker(meals) : undefined,
        values: [date.nutritionIntake?.[metric] ?? null, date.nutritionTarget?.[metric] ?? null],
        details: [
          ...meals.map((meal) => `${t(MEAL_LABELS[meal.meal])} · ${meal.kcal === null ? "—" : Math.round(meal.kcal) + " kcal"} · ${flexibleMarkerReason(meal, en)}`),
          date.nutritionIntake && (!date.foodComplete || date.day === today) ? (en ? "Partial-day log" : "当天记录可能未齐") : "",
          date.nutritionTarget ? date.targetSaved ? (en ? "Saved daily target" : "当日保存目标")
            : date.day === today ? (en ? "Current target" : "当前目标") : (en ? "Retrospective estimate" : "回算目标") : "",
        ].filter(Boolean).join(" · "),
      };
    });
    return <section className="nutrition-chart">
      <h3>{title}</h3>
      <div className="analytics-stats">
        <div><span>{en ? "Past-day average" : "过去日期日均摄入"}</span><strong>{stats.average === null ? "—" : `${number.format(stats.average)} ${unit}`}</strong></div>
        <div><span>{en ? "Days with intake (including today)" : "摄入记录覆盖（含今天）"}</span><strong>{stats.recorded}/{range}</strong></div>
        <div><span>{en ? "Target met · complete days" : "目标达成 · 记全的日期"}</span><strong>{stats.complete ? `${stats.met}/${stats.complete}` : "—"}</strong></div>
      </div>
      {stats.recorded ? <AnalyticsPlot points={points} unit={unit} label={title} zero series={[
        { label: en ? "Logged intake" : "实际记录", color: metric === "kcal" ? "var(--accent)" : `var(--nutrition-${metric})` },
        { label: en ? "Daily target" : "每日目标", color: "var(--muted)", dashed: true },
      ]}/> : <p className="analytics-empty">{en ? "Add a food entry to see intake against your targets." : "添加饮食记录后即可比较实际摄入与目标。"}</p>}
      {metric === "kcal" && <p className="fine flexible-legend">
        <i className="flexible-dot" aria-hidden="true"/> {en ? "Flexible Meal · confirmed" : "放纵餐 · 人工确认"}
        <i className="flexible-dot" data-source="automatic" aria-hidden="true"/> {en ? "Possible · automatic" : "可能的放纵餐 · 自动识别"}
      </p>}
    </section>;
  }
  const rankings = [
    { title: en ? "Most frequent" : "近期常吃", key: "frequency", unit: en ? "days" : "天" },
    { title: en ? "Top calorie sources" : "主要热量来源", key: "kcal", unit: "kcal" },
    { title: en ? "Top protein sources" : "主要蛋白质来源", key: "protein", unit: "g" },
  ] as const;
  return <section className="card padded analytics-card">
    <CardHead title={en ? "Nutrition trends" : "营养趋势"} icon="chart"/>
    {flexible}
    <div className="analytics-controls">
      <AnalyticsSelect value={range} onChange={setRange} label={en ? "Period" : "范围"} options={[[7, en ? "7 days" : "7 天"], [30, en ? "30 days" : "30 天"], [90, en ? "90 days" : "90 天"]]}/>
    </div>
    {chart("kcal")}
    {chart("protein")}
    <details className="analytics-food-sources">
      <summary>{en ? "Carbs and fat" : "碳水和脂肪"}</summary>
      {chart("carbs")}
      {chart("fat")}
    </details>
    <details className="analytics-food-sources">
      <summary>{en ? "How targets are compared" : "目标对比口径"}</summary>
      <p className="fine">{en ? "Saved targets take priority. Other historical targets are estimates. Averages exclude today. Target checks use complete past days: calories at or below target, protein at or above, carbs and fat within ±10%."
        : "优先使用当天保存的目标，其他历史目标为回算。日均不含今天。达成率仅统计记全的过去日期：热量不超目标，蛋白质达标，碳水和脂肪在目标 ±10% 内。"}</p>
    </details>
    <details className="analytics-food-sources">
      <summary>{en ? "How targets are compared" : "目标对比口径"}</summary>
      <p className="fine">{en ? "Saved targets take priority. Goal counts use completed past days: calories at or below target, protein at or above, and carbs and fat within ±10%." :
        "优先使用当日保存目标。达成率按过去已记全的日期计算：热量不超目标，蛋白质达到目标，碳水和脂肪在目标 ±10% 内。"}</p>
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
