"use client";

import { useMemo, useState } from "react";
import { planNextMeal } from "../lib/meal-plan";
import type { CalendarDayStats } from "../lib/calendar";
import type { FoodDraft, Row } from "../lib/model";
import { number, portionText, whole } from "../lib/nutrition";
import { useLanguage } from "./language";
import { Button } from "./ui";

export function NextMeal({ rows, today, stats, open }: {
  rows: Row[]; today: string; stats: CalendarDayStats; open: (foods: FoodDraft[]) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const result = useMemo(() => expanded ? planNextMeal(rows, today, stats.nutritionTarget, stats.nutritionIntake, stats.uncomputedFood) : null,
    [expanded, rows, today, stats.nutritionTarget, stats.nutritionIntake, stats.uncomputedFood]);
  return <details className="card padded analytics-food-sources feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Next meal ideas" : "下一餐建议"}</summary>
    {result && <div className="analytics-group">
      <p className="fine">{result.status === "unavailable" ? (en ? "Check your logged nutrition and today’s target to see suggestions." : "请先核对已记营养与今日目标。")
        : result.status === "small" || result.status === "no-fit" ? (en ? "There’s little room in the estimate for a typical meal. Check your log and hunger before deciding what to eat." : "按当前估算，很难搭出一顿正常份量的餐食。先核对记录，再按饥饿程度决定。")
        : (en ? "Ideas use today’s estimated budget and familiar foods. Serving sizes are editable and a meal may cover only part of a daily target." : "搭配参考今日估算预算和常吃食物。份量可编辑，一餐可以只补足部分目标。")}</p>
      {result.options.map(({ foods, total, key }) => <div className="feature-row" key={key}>
        <div><p>{foods.map((food) => `${t(food.name)} ${portionText(food, language)}`).join(" · ")}</p>
          <p className="fine">{whole.format(total.kcal)} kcal · {t("蛋白质")} {number.format(total.protein)} g · {t("碳水")} {number.format(total.carbs)} g · {t("脂肪")} {number.format(total.fat)} g</p></div>
        <Button variant="quiet" onClick={() => open(foods)}>{en ? "Review meal" : "编辑并确认"}</Button>
      </div>)}
    </div>}
  </details>;
}
