"use client";

import { useRef, useState } from "react";
import { TZ } from "../lib/dates";
import { SLEEP_SEGMENT_KINDS, type SleepSegment, type SleepSegments } from "../lib/model";
import { normalizedSleepSegments, sleepClock, sleepDuration, type sleepDay } from "../lib/sleep";
import { useLanguage } from "./language";
import { Button } from "./ui";

const clock = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ, dateStyle: "short", timeStyle: "short" });
const timeInput = (value: string) => clock.format(new Date(value)).replace(" ", "T");

function pacificTime(value: string) {
  if (!value) return "";
  const utc = Date.parse(value + "Z");
  if (!Number.isFinite(utc)) return "";
  const matches = [7, 8].map((h) => new Date(utc + h * 3600_000).toISOString()).filter((time) => timeInput(time) === value.slice(0, 16));
  return matches.length === 1 ? matches[0] : "";
}

export function SleepSegmentEditor({ day, current, save }: {
  day: string; current: SleepSegment[]; save: (record: SleepSegments) => Promise<void>;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const names = en ? { main: "Main sleep", nap: "Nap", catch_up: "Catch-up sleep" } : { main: "主要睡眠", nap: "午睡", catch_up: "分段补觉" };
  const [draft, setDraft] = useState<SleepSegment[] | null>(null);
  const [split, setSplit] = useState<number | null>(null);
  const [splitTime, setSplitTime] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  function readDraft() {
    return Array.from(panel.current?.querySelectorAll<HTMLFieldSetElement>("fieldset[data-interval]") ?? []).map((field) => ({
      kind: field.querySelector("select")!.value as SleepSegment["kind"],
      startAt: field.querySelector<HTMLInputElement>('[name="start"]')!.value,
      endAt: field.querySelector<HTMLInputElement>('[name="end"]')!.value,
    }));
  }
  const edit = () => setDraft(current.map((item) => ({ ...item, startAt: timeInput(item.startAt), endAt: timeInput(item.endAt) })));
  const update = (index: number, patch: Partial<SleepSegment>) => setDraft((items) =>
    items?.map((item, i) => i === index ? { ...item, ...patch } : item) ?? null);
  const convert = (item: SleepSegment) => ({ ...item, startAt: pacificTime(item.startAt), endAt: pacificTime(item.endAt) });
  const invalid = en ? "Check the Pacific times and wake date. Repeated or skipped DST times need an explicit offset through Muse." :
    "请核对太平洋时间和醒来日期。夏令时重复或跳过的时间需要通过 Muse 提供明确的时区偏移。";
  async function apply() {
    const record = normalizedSleepSegments(day, readDraft().map(convert));
    if (!record || record.segments.some(({ endAt }) => Date.parse(endAt) > Date.now())) return setError(invalid);
    setPending(true);
    try { await save(record); setDraft(null); setError(""); }
    catch { setError(en ? "Save failed. Check the latest record and try again." : "保存失败，请核对最新记录后重试。"); }
    finally { setPending(false); }
  }
  function mergeAdjacent() {
    if (!draft) return;
    const merged: SleepSegment[] = [];
    for (const item of readDraft().sort((a, b) => a.startAt.localeCompare(b.startAt))) {
      const last = merged.at(-1);
      if (last && last.kind === item.kind && item.startAt && item.endAt && item.startAt <= last.endAt) {
        if (item.endAt > last.endAt) last.endAt = item.endAt;
      } else merged.push({ ...item });
    }
    setDraft(merged);
  }
  return <details className="energy-breakdown" ref={panel}>
    <summary>{en ? "Sleep segments and naps" : "多段睡眠与午睡"}</summary>
    <p className="fine">{en ? "Enter periods you actually slept, in Pacific time. Keep waking gaps between periods." :
      "填写实际睡着的区间，时间按太平洋时间。起床活动的间隔单独保留。"}</p>
    {!draft ? <>
      {current.map((item) => <p className="fine" key={item.startAt + item.kind}>{names[item.kind]} · {sleepClock(item.startAt)}–{sleepClock(item.endAt)}</p>)}
      <Button variant="quiet" onClick={edit}>{en ? "Edit intervals" : "编辑睡眠区间"}</Button>
    </> : <>
      {draft.map((item, index) => <fieldset key={index} className="sleep-segment-fields" data-interval>
        <legend>{en ? `Segment ${index + 1}` : `第 ${index + 1} 段`}</legend>
        <label>{en ? "Type" : "类型"}<select value={item.kind} onChange={(event) => update(index, { kind: event.currentTarget.value as SleepSegment["kind"] })}>
          {SLEEP_SEGMENT_KINDS.map((kind) => <option key={kind} value={kind}>{names[kind]}</option>)}
        </select></label>
        <label>{en ? "Start (PT)" : "开始（太平洋时间）"}<input type="datetime-local" name="start" value={item.startAt} onInput={(event) => update(index, { startAt: event.currentTarget.value })}/></label>
        <label>{en ? "End (PT)" : "结束（太平洋时间）"}<input type="datetime-local" name="end" value={item.endAt} onInput={(event) => update(index, { endAt: event.currentTarget.value })}/></label>
        <Button variant="quiet" onClick={() => setDraft(readDraft().filter((_, i) => i !== index))}>{en ? "Remove" : "移除"}</Button>
        <Button variant="quiet" disabled={draft.length >= 24} onClick={() => { setDraft(readDraft()); setSplit(index); setSplitTime(""); }}>{en ? "Split" : "拆分"}</Button>
        {split === index && <><label>{en ? "Split at" : "拆分时间"}<input type="datetime-local" value={splitTime} onInput={(event) => setSplitTime(event.currentTarget.value)}/></label>
          <Button variant="quiet" disabled={splitTime <= item.startAt || splitTime >= item.endAt} onClick={() => {
            const typed = readDraft();
            const entry = typed[index];
            if (splitTime <= entry.startAt || splitTime >= entry.endAt) return;
            setDraft([...typed.slice(0, index), { ...entry, endAt: splitTime }, { ...entry, startAt: splitTime }, ...typed.slice(index + 1)]);
            setSplit(null);
          }}>{en ? "Apply split" : "确认拆分"}</Button></>}
      </fieldset>)}
      <Button variant="quiet" disabled={draft.length >= 24} onClick={() => setDraft([...readDraft(), { kind: "nap", startAt: "", endAt: "" }])}>
        {en ? "Add interval" : "添加区间"}
      </Button>
      <Button variant="quiet" disabled={draft.length < 2} onClick={mergeAdjacent}>{en ? "Merge touching intervals" : "合并相接的同类区间"}</Button>
      <Button variant="primary" disabled={pending} onClick={() => void apply()}>{en ? "Save intervals" : "保存区间"}</Button>
      <Button variant="quiet" onClick={() => { setDraft(null); setError(""); setSplit(null); }}>{en ? "Cancel" : "取消"}</Button>
      {error && <p role="alert" className="fine">{error}</p>}
    </>}
  </details>;
}

export function AdditionalSleep({ data, details = false }: { data: ReturnType<typeof sleepDay>; details?: boolean }) {
  const { language } = useLanguage();
  const en = language === "en";
  if ((!data.recordedSegments && !data.overlappingSource) || (!details && !data.extraMinutes)) return null;
  if (data.ambiguous && data.extraMinutes === null) return <p className="fine">{en ?
    "The imported total may already include these intervals. Additional sleep cannot be separated yet." :
    "来源总时长可能已包含这些分段，暂时无法单独累计补觉。"}</p>;
  return <p className="sleep-caption">
    {details && data.mainMinutes !== null && <>{en ? "Main sleep" : "主要睡眠"} {sleepDuration(data.mainMinutes, en)} · </>}
    {en ? "Additional sleep" : "额外睡眠"} {sleepDuration(data.extraMinutes ?? 0, en)} · {en ? "Daily total" : "全天合计"} {sleepDuration(data.totalMinutes ?? 0, en)}
    {details && data.overlappingSource && <> · {en ? "Some overlapping source time could not be counted" : "部分重叠的来源睡眠时段待核对"}</>}
  </p>;
}
