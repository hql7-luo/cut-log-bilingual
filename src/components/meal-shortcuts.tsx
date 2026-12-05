"use client";

import { useMemo, useState } from "react";
import { compactDay, shiftDay } from "../lib/dates";
import { draftMealItem, recurringMeals, validMealCombination } from "../lib/meal-shortcuts";
import { MEALS, MEAL_LABELS, type FoodDraft, type LogRow, type Meal, type MealCombination } from "../lib/model";
import { useLanguage } from "./language";
import { Button, ErrorText, Field } from "./ui";

export function MealShortcuts({ rows, saved, today, selected, preview, save, remove }: {
  rows: LogRow<"food">[]; saved: LogRow<"meal_combo">[]; today: string; selected: string;
  preview: (meal: Meal, items: FoodDraft[]) => void; save: (combo: MealCombination) => Promise<void>;
  remove: (group: LogRow<"meal_combo">) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [source, setSource] = useState<"selected" | "yesterday">("selected");
  const [meal, setMeal] = useState<Meal>("breakfast");
  const [name, setName] = useState("");
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const date = source === "selected" ? selected : shiftDay(today, -1);
  const dayMeals = rows.filter(({ payload }) => payload.day === date);
  const chosenMeal = dayMeals.some(({ payload }) => payload.meal === meal) ? meal : dayMeals[0]?.payload.meal ?? meal;
  const items = dayMeals.filter(({ payload }) => payload.meal === chosenMeal)
    .sort((a, b) => a.payload.time - b.payload.time).map(({ payload }) => draftMealItem(payload));
  const frequent = useMemo(() => expanded ? recurringMeals(rows, today) : [], [expanded, rows, today]);

  async function saveGroup() {
    if (busy) return;
    setError("");
    const combo = { name: name.trim(), meal: chosenMeal, items };
    if (!validMealCombination(combo)) {
      setError(en ? "Enter a name and select a meal with up to 16 complete food entries." : "填写名称并选择不超过 16 项、营养已确认的餐食。");
      return;
    }
    setBusy(true);
    try { await save(combo); setNaming(false); setName(""); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <details className="card padded feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Meal shortcuts" : "快捷餐食"}</summary>
    {expanded && <div className="analytics-group">
      <div className="form-grid">
        <Field label={en ? "Copy from" : "餐食来源"}><select value={source} onChange={(event) => setSource(event.target.value as typeof source)}>
          <option value="selected">{en ? "Selected date" : "所选日期"} · {compactDay(selected, language)}</option>
          <option value="yesterday">{en ? "Yesterday" : "昨天"} · {compactDay(shiftDay(today, -1), language)}</option>
        </select></Field>
        <Field label={en ? "Meal" : "餐次"}><select value={chosenMeal} onChange={(event) => setMeal(event.target.value as Meal)}>
          {MEALS.map((value) => <option key={value} value={value} disabled={dayMeals.length > 0 && !dayMeals.some(({ payload }) => payload.meal === value)}>
            {t(MEAL_LABELS[value])}</option>)}
        </select></Field>
      </div>
      <div className="inline-actions wrap">
        <Button disabled={!items.length} onClick={() => preview(chosenMeal, items)}>{en ? "Copy to today" : "复制到今天"}</Button>
        <Button variant="quiet" disabled={!items.length} onClick={() => { setNaming((open) => !open); setError(""); }}>
          {en ? "Save as combination" : "保存为常用组合"}</Button>
      </div>
      {naming && <div className="form-stack"><Field label={en ? "Combination name" : "组合名称"}>
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60}/></Field>
        <div><Button variant="primary" onClick={saveGroup} disabled={busy || !name.trim()}>{en ? "Save combination" : "保存组合"}</Button></div>
        <ErrorText>{error}</ErrorText>
      </div>}
      {saved.length > 0 && <><strong>{en ? "Saved combinations" : "常用组合"}</strong><ul className="feature-entry-list">
        {saved.map((group) => <li key={group.id}>
          <strong>{t(group.payload.name)}</strong>
          <p className="fine">{group.payload.items.map(({ name }) => t(name)).join(en ? ", " : "、")}</p>
          <div className="inline-actions wrap">
            <button className="text-link" type="button" onClick={() => preview(group.payload.meal, group.payload.items)}>{en ? "Review and use" : "预览并使用"}</button>
            <button className="text-link" type="button" onClick={() => { if (window.confirm(en ? "Remove this combination?" : "删除这个常用组合？")) remove(group); }}>
              {en ? "Remove" : "删除"}</button>
          </div>
        </li>)}
      </ul></>}
      {frequent.length > 0 && <><strong>{en ? "Repeated in the last 30 days" : "最近 30 天常吃的搭配"}</strong><ul className="feature-entry-list">
        {frequent.map((group) => <li key={group.meal + group.day}>
          <button type="button" className="text-link" onClick={() => preview(group.meal, group.items)}>{t(MEAL_LABELS[group.meal])} · {group.count} {en ? "days" : "天"}</button>
          <p className="fine">{group.items.map(({ name }) => t(name)).join(en ? ", " : "、")}</p>
        </li>)}
      </ul></>}
    </div>}
  </details>;
}
