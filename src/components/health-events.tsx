"use client";

import { useState } from "react";
import { compactDay, dateRangeLabel } from "../lib/dates";
import type { Language } from "../lib/locale";
import { eventLabels, eventsInRange, validHealthEvent } from "../lib/health-events";
import { HEALTH_EVENT_KINDS, type HealthEvent, type LogRow, type Row } from "../lib/model";
import { useLanguage } from "./language";
import { Button, ErrorText, Field } from "./ui";

export type SaveHealthEvent = (event: HealthEvent, before?: LogRow<"health_event">) => Promise<void>;

function eventDates({ start, end }: HealthEvent, language: Language) {
  return start === end ? compactDay(start, language, true) : dateRangeLabel(start, end, language);
}

export function EventContext({ rows, from, through }: { rows: Row[]; from: string; through: string }) {
  const { language } = useLanguage();
  const en = language === "en";
  const personal = rows.some(({ sample, kind }) => !sample && ["health_event", "food", "weight", "workout"].includes(kind));
  const events = eventsInRange(rows, from, through, personal);
  if (!events.length) return null;
  return <details className="analytics-food-sources event-context">
    <summary>{en ? "Health events" : "同期健康事件"} · {events.length}</summary>
    <ul className="feature-entry-list">{events.map(({ id, payload }) => <li key={id}>
      <strong>{payload.title || eventLabels[payload.category][en ? 1 : 0]}</strong> <span className="fine">{eventDates(payload, language)}</span>
    </li>)}</ul>
    <p className="fine">{en ? "These events provide date context. They do not establish a cause." : "事件仅提供日期背景，不能据此判断因果。"}</p>
  </details>;
}

export function DayEvents({ rows, day, today, save, remove }: {
  rows: Row[]; day: string; today: string; save: SaveHealthEvent; remove: (row: LogRow<"health_event">) => Promise<void> | void;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const [item, setItem] = useState<LogRow<"health_event">>();
  const [draft, setDraft] = useState<HealthEvent>();
  const [sameDay, setSameDay] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entries = eventsInRange(rows, day, day);
  const set = (partial: Partial<HealthEvent>) => setDraft((before) => before && { ...before, ...partial });
  function edit(before?: LogRow<"health_event">) {
    setItem(before);
    setSameDay(!before || before.payload.start === before.payload.end);
    setDraft(before?.payload ?? { category: "illness", start: day, end: day, title: "", note: "" });
    setError("");
  }
  async function confirm() {
    if (!draft || busy) return;
    const event = { ...draft, title: draft.title.trim(), note: draft.note.trim(), end: sameDay ? draft.start : draft.end };
    if (!validHealthEvent(event, today)) {
      setError(en ? "Check the date range and enter a name for Other events." : "请检查日期；选择其他类别时需填写名称。");
      return;
    }
    setBusy(true);
    setError("");
    try { await save(event, item); setDraft(undefined); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="analytics-food-sources events-editor">
    <summary>{en ? "Health events" : "健康事件"}{entries.length ? ` · ${entries.length}` : ""}</summary>
    {entries.length > 0 && <ul className="feature-entry-list">{entries.map((row) => <li key={row.id}>
      <strong>{row.payload.title || eventLabels[row.payload.category][en ? 1 : 0]}</strong>
      <p className="fine">{eventDates(row.payload, language)}{row.payload.note && ` · ${row.payload.note}`}</p>
      <div className="inline-actions wrap">
        <button type="button" className="text-link" onClick={() => edit(row)}>{en ? "Edit event" : "编辑事件"}</button>
        <button type="button" className="text-link" onClick={() => { if (window.confirm(en ? "Delete this health event?" : "删除这个健康事件？")) void remove(row); }}>
          {en ? "Delete event" : "删除事件"}</button>
      </div>
    </li>)}</ul>}
    {!draft ? <Button variant="quiet" icon="plus" onClick={() => edit()}>{en ? "Add health event" : "添加健康事件"}</Button> :
      <div className="form-stack">
        <Field label={en ? "Category" : "类别"}><select value={draft.category} onChange={(event) => set({ category: event.currentTarget.value as HealthEvent["category"] })}>
          {HEALTH_EVENT_KINDS.map((kind) => <option key={kind} value={kind}>{eventLabels[kind][en ? 1 : 0]}</option>)}
        </select></Field>
        <div className="form-grid"><Field label={en ? "Start date" : "开始日期"}><input type="date" value={draft.start} max={today}
          onChange={(event) => set({ start: event.currentTarget.value })}/></Field>
          {!sameDay && <Field label={en ? "End date" : "结束日期"}><input type="date" value={draft.end} min={draft.start} max={today}
            onChange={(event) => set({ end: event.currentTarget.value })}/></Field>}</div>
        <label className="checkbox"><input type="checkbox" checked={!sameDay} onChange={(event) => {
          setSameDay(!event.currentTarget.checked);
          if (event.currentTarget.checked && draft.end < draft.start) set({ end: draft.start });
        }}/>{en ? "Spans multiple days" : "持续多天"}</label>
        <Field label={en ? "Event name" : "事件名称"}><input value={draft.title} maxLength={60} placeholder={eventLabels[draft.category][en ? 1 : 0]}
          onChange={(event) => set({ title: event.currentTarget.value })}/></Field>
        <Field label={en ? "Note (optional)" : "备注（选填）"}><textarea value={draft.note} maxLength={400} rows={2}
          onChange={(event) => set({ note: event.currentTarget.value })}/></Field>
        <div className="inline-actions wrap">
          <Button variant="primary" disabled={busy} onClick={confirm}>{en ? "Save event" : "保存事件"}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => setDraft(undefined)}>{en ? "Cancel" : "取消"}</Button>
        </div><ErrorText>{error}</ErrorText>
      </div>}
  </details>;
}
