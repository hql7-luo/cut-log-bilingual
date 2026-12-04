"use client";

import { useEffect, useRef, useState } from "react";
import { chartAxis } from "../lib/chart-axis";
import { compactDay, dateTitle, isDay, shiftDay } from "../lib/dates";
import { sleepDuration, type sleepTrend } from "../lib/sleep";
import { sleepStages, SLEEP_STAGES } from "../lib/sleep-quality";
import { useLanguage } from "./language";
import { IconButton } from "./ui";

const words = {
  zh: { core: "核心", deep: "深睡", rem: "REM", awake: "清醒", unknown: "未分期", unset: "未知" },
  en: { core: "Core", deep: "Deep", rem: "REM", awake: "Awake", unknown: "Unclassified", unset: "Unknown" },
};

function compactDuration(minutes: number, english: boolean) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? (english ? `${hours}h${remainder ? `${remainder}m` : ""}` : `${hours}时${remainder ? ` ${remainder}分` : ""}`) : `${remainder}${english ? "m" : "分"}`;
}

export function SleepTrendPlot({ slots, day, today, goal, gap, select }: {
  slots: ReturnType<typeof sleepTrend>["slots"]; day: string; today: string; goal?: number; gap: string; select: (date: string) => void;
}) {
  const { language } = useLanguage();
  const en = language === "en";
  const labels = words[language];
  const [percent, setPercent] = useState(false);
  const [hover, setHover] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const inspected = slots.find((slot) => slot.day === (hover ?? focused)) ?? slots.at(-1)!;
  const previous = shiftDay(day, -1);
  const breakdown = inspected.night ? sleepStages(inspected.night) : null;
  const displayGoal = goal !== undefined && Number.isFinite(goal) && goal > 0 ? goal : 420;
  const highest = Math.max(540, displayGoal, ...slots.map(({ night }) => night ? night.asleep_minutes + (night.awake_minutes ?? 0) : 0));
  const axis = chartAxis(0, (highest + 25) / 60, 1, 5);
  const ceiling = percent ? 108 : axis.max * 60;
  const ticks = percent ? [0, 25, 50, 75, 100] : axis.ticks.map((hour) => hour * 60);
  const marker = (value: number) => ({ bottom: `${100 * value / ceiling}%` });

  useEffect(() => {
    if (scroller.current && slots.length > 7) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [slots.length]);

  return <div className="sleep-chart" data-range={slots.length}>
    <div className="sleep-chart-heading">
      <div className="sleep-chart-browse" role="group" aria-label={en ? "Browse sleep dates" : "浏览睡眠日期"}>
        <IconButton icon="arrow" className="date-step date-step-back" label={en ? "Previous day" : "前一天"}
          disabled={!isDay(previous)} onClick={() => { setHover(undefined); setFocused(undefined); select(previous); }}/>
        <div className="sleep-chart-reading" aria-live="polite">
          <time dateTime={inspected.day}>{dateTitle(inspected.day, language)}</time>
          <strong>{inspected.night ? sleepDuration(inspected.night.asleep_minutes, en) : gap}</strong>
        </div>
        <IconButton icon="arrow" className="date-step" label={en ? "Next day" : "后一天"}
          disabled={day >= today} onClick={() => { setHover(undefined); setFocused(undefined); select(shiftDay(day, 1)); }}/>
      </div>
      <div className="segments compact" role="group" aria-label={en ? "Sleep chart units" : "睡眠图表单位"}>
        <button type="button" aria-pressed={!percent} onClick={() => setPercent(false)}>{en ? "Duration" : "实际时长"}</button>
        <button type="button" aria-pressed={percent} onClick={() => setPercent(true)}>{en ? "Stage share" : "阶段占比"}</button>
      </div>
      {!percent && <span className="sleep-chart-goal"><i aria-hidden="true"/>{en ? "Goal" : "目标"} {compactDuration(displayGoal, en)}</span>}
    </div>
    <div className="sleep-chart-scroll" data-long={slots.length > 7} ref={scroller}>
      <div className="sleep-chart-grid" style={slots.length > 7 ? { minWidth: slots.length * 36 + 33 } : undefined}>
        <div className="sleep-chart-y" aria-hidden="true">
          {ticks.map((value) => <span key={value} style={marker(value)}>{percent ? `${value}%` : `${value / 60}${en ? "h" : "时"}`}</span>)}
        </div>
        <div className="sleep-chart-body" role="group" aria-label={en ? "Sleep stages by wake date" : "按醒来日期显示睡眠阶段"}>
          <div className="sleep-chart-guides" aria-hidden="true">
            {ticks.map((value) => <i key={value} style={marker(value)}/>)}
            {!percent && <i className="sleep-chart-goal-line" style={marker(displayGoal)}/>}
          </div>
          <div className="sleep-chart-columns" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
            {slots.map(({ day: date, night }) => {
              const stages = night ? sleepStages(night) : null;
              const asleep = stages?.asleep ?? 0;
              const total = percent ? (asleep > 0 ? 100 : 0) : asleep;
              const awake = !percent ? stages?.awake ?? 0 : 0;
              const duration = night ? sleepDuration(night.asleep_minutes, en) : gap;
              return <button key={date} type="button" className="sleep-chart-night" data-recorded={Boolean(night)}
                data-inspected={inspected.day === date} aria-current={date === day ? "date" : undefined}
                aria-label={`${dateTitle(date, language)} · ${duration}`}
                onPointerMove={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setHover(date); }}
                onPointerLeave={() => setHover(undefined)} onFocus={() => setFocused(date)} onBlur={() => setFocused(undefined)}
                onClick={() => { setHover(undefined); setFocused(date); select(date); }}>
                {stages ? <>
                  <span aria-hidden="true" className="sleep-stack" style={{ height: `${100 * total / ceiling}%` }}>
                    {asleep > 0 && SLEEP_STAGES.map((stage) => stages.drawing[stage] > 0 && <i key={stage} data-stage={stage}
                      style={{ height: `${100 * stages.drawing[stage] / asleep}%` }}/>)}
                    {asleep > 0 && !!stages.unclassified && <i data-stage="unknown" style={{ height: `${100 * stages.unclassified / asleep}%` }}/>}
                  </span>
                  {awake > 0 && <span className="sleep-awake-separate" aria-hidden="true" style={{ ...marker(total), height: `${100 * awake / ceiling}%` }}/>}
                  <span aria-hidden="true" className="sleep-chart-value" style={marker(total + awake)}>
                    {compactDuration(night!.asleep_minutes, en).split(" ").map((part) => <span key={part}>{part}</span>)}
                  </span>
                </> : <span className="sleep-chart-missing" aria-hidden="true"/>}
                <span className="sleep-chart-date" aria-hidden="true">{compactDay(date)}</span>
              </button>;
            })}
          </div>
        </div>
      </div>
    </div>
    <div className="sleep-plot-readout" aria-live="polite">
      {[...SLEEP_STAGES, "awake", "unknown"].map((entry) => {
        const stage = entry as keyof typeof labels;
        const value = stage === "awake" ? breakdown?.awake : stage === "unknown" ? breakdown?.unclassified :
          stage === "unset" ? null : breakdown?.minutes[stage];
        const share = stage === "core" || stage === "deep" || stage === "rem" ? breakdown?.share[stage] : null;
        return <span key={stage}><i data-stage={stage}/>{labels[stage]} <strong>{value == null ? labels.unset : compactDuration(value, en)}
          {share != null && ` · ${Math.round(share)}%`}</strong></span>;
      })}
    </div>
    {breakdown?.incompatible ? <p className="fine">{en ? "Stage totals exceed recorded sleep. The chart shows unclassified sleep for this night." :
      "阶段合计超过实际睡眠，图中这晚显示为未分期睡眠。"}</p> :
      breakdown?.rounding ? <p className="fine">{en ? "Source stage totals are within two minutes of recorded sleep." : "阶段合计与实际时长相差不超过两分钟，可能来自取整。"}</p> : null}
  </div>;
}
