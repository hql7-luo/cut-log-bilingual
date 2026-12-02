"use client";

import { useEffect, useState } from "react";
import { useLanguage } from "./language";

const presets = [60, 90, 120, 180] as const;
type Duration = typeof presets[number] | "custom";

export function RestTimer() {
  const { language } = useLanguage();
  const en = language === "en";
  const [duration, setDuration] = useState<Duration>(90);
  const [custom, setCustom] = useState("75");
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [clock, setClock] = useState(0);
  const seconds = duration === "custom" ? Number(custom) : duration;
  const valid = Number.isInteger(seconds) && seconds >= 5 && seconds <= 900;
  const left = endsAt === null ? null : Math.max(0, Math.ceil((endsAt - clock) / 1000));
  const running = left !== null && left > 0;
  useEffect(() => {
    if (!running) return;
    const update = () => setClock(Date.now());
    const id = window.setInterval(update, 250);
    document.addEventListener("visibilitychange", update);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", update); };
  }, [running]);

  // Keep timer state local so it never changes or replaces a saved workout draft.
  function start() {
    if (!valid) return;
    const now = Date.now();
    setClock(now);
    setEndsAt(now + seconds * 1000);
  }

  return <details className="rest-timer">
    <summary>{en ? "Rest timer" : "组间休息计时"}{left !== null && <span className="timer-digits" aria-hidden="true">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>}</summary>
    <div className="rest-timer-controls">
      <div className="segments compact" role="group" aria-label={en ? "Rest duration in seconds" : "休息秒数"}>
        {([...presets, "custom"] as const).map((value) => <button type="button" key={value} aria-pressed={duration === value}
          onClick={() => setDuration(value)}>{value === "custom" ? (en ? "Custom" : "自定义") : en ? `${value}s` : `${value} 秒`}</button>)}
      </div>
      {duration === "custom" && <label>{en ? "Seconds (5–900)" : "秒（5–900）"}
        <input type="number" inputMode="numeric" min={5} max={900} step={1} value={custom} onChange={(event) => setCustom(event.target.value)}/>
      </label>}
      <div className="inline-actions wrap">
        <button type="button" className="button" onClick={start} disabled={!valid}>{running ? (en ? "Restart" : "重新计时") : (en ? "Start timer" : "开始计时")}</button>
        {running && <button type="button" className="text-link" onClick={() => setEndsAt(null)}>{en ? "Cancel timer" : "取消计时"}</button>}
      </div>
      <span role="status" className="fine">{left === 0 ? (en ? "Rest time complete." : "休息时间结束。") : ""}</span>
    </div>
  </details>;
}
