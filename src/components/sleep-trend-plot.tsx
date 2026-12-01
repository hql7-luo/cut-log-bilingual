"use client";

import { useState } from "react";
import { chartAxis } from "../lib/chart-axis";
import { compactDay, dateTitle, isDay, shiftDay } from "../lib/dates";
import { sleepDuration, type sleepTrend } from "../lib/sleep";
import { useLanguage } from "./language";
import { IconButton } from "./ui";

// Use short hour and minute labels above the bars.
function compactDuration(minutes: number, english: boolean) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (english) return hours ? `${hours}h${remainder ? `${remainder}m` : ""}` : `${remainder}m`;
  return hours ? `${hours}时${remainder ? ` ${remainder}分` : ""}` : `${remainder}分`;
}

type Props = {
  slots: ReturnType<typeof sleepTrend>["slots"];
  day: string;
  today: string;
  goal?: number;
  gap: string;
  select: (date: string) => void;
};

export function SleepTrendPlot({ slots, day, today, goal, gap, select }: Props) {
  const { language } = useLanguage();
  const en = language === "en";
  const [hover, setHover] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const inspected = slots.find((slot) => slot.day === (hover ?? focused)) ?? slots[slots.length - 1];
  const previous = shiftDay(day, -1);
  const isWeek = slots.length === 7;
  const goalMinutes = goal !== undefined && Number.isFinite(goal) && goal > 0 ? goal : undefined;
  // Round the axis to whole hours without rounding the recorded durations.
  const highest = Math.max(540, goalMinutes ?? 0, ...slots.map(({ night }) => night?.asleep_minutes ?? 0));
  const hours = chartAxis(0, highest / 60, 1, 5);
  const ceiling = hours.max * 60;
  const ticks = hours.ticks.map((hour) => hour * 60);
  const goalLabel = goalMinutes === undefined ? null : compactDuration(goalMinutes, en);
  const marker = (minutes: number) => ({ bottom: `${100 * minutes / ceiling}%` });

  return <div className="sleep-chart" data-range={slots.length}>
    <div className="sleep-chart-heading">
      <div className="sleep-chart-browse" role="group" aria-label={en ? "Browse sleep dates" : "浏览睡眠日期"}>
        <IconButton icon="arrow" className="date-step date-step-back" label={en ? "Previous day" : "前一天"}
          disabled={!isDay(previous)} onClick={() => select(previous)}/>
        <div className="sleep-chart-reading" aria-live="polite">
          <time dateTime={inspected.day}>{dateTitle(inspected.day, language)}</time>
          <strong>{inspected.night ? sleepDuration(inspected.night.asleep_minutes, en) : gap}</strong>
        </div>
        <IconButton icon="arrow" className="date-step" label={en ? "Next day" : "后一天"}
          disabled={day >= today} onClick={() => select(shiftDay(day, 1))}/>
      </div>
      {goalLabel && <span className="sleep-chart-goal"><i aria-hidden="true"/>{en ? "Goal" : "目标"} {goalLabel}</span>}
    </div>
    <div className="sleep-chart-grid">
      <div className="sleep-chart-y" aria-hidden="true">
        {ticks.map((minutes) => <span key={minutes} style={marker(minutes)}>
          {minutes / 60}{en ? "h" : "时"}
        </span>)}
      </div>
      <div className="sleep-chart-body" role="group" aria-label={en ? "Sleep duration by wake date" : "按醒来日期显示睡眠时长"}>
        <div className="sleep-chart-guides" aria-hidden="true">
          {ticks.map((minutes) => <i key={minutes} style={marker(minutes)}/>)}
          {goalMinutes !== undefined && <i className="sleep-chart-goal-line" style={marker(goalMinutes)}/>}
        </div>
        <div className="sleep-chart-columns" style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(0, 1fr))` }}>
          {slots.map(({ day: date, night }, index) => {
            const labelDay = isWeek || (index % 7 === 0 && index < 28) || index === slots.length - 1;
            const duration = night ? sleepDuration(night.asleep_minutes, en) : gap;
            return <button key={date} type="button" className="sleep-chart-night" data-recorded={Boolean(night)}
              data-inspected={inspected.day === date} aria-current={date === day ? "date" : undefined}
              aria-label={`${dateTitle(date, language)} · ${duration}`}
              onPointerMove={(event) => { if (event.pointerType === "mouse" || event.pointerType === "pen") setHover(date); }}
              onPointerLeave={() => setHover(undefined)}
              onFocus={() => setFocused(date)} onBlur={() => setFocused(undefined)}
              onClick={() => { setHover(undefined); select(date); }}>
              {night ? <>
                <span aria-hidden="true" className="sleep-chart-bar" style={{ height: `${100 * night.asleep_minutes / ceiling}%` }}/>
                {isWeek && <span aria-hidden="true" className="sleep-chart-value"
                  style={{ bottom: `calc(${100 * night.asleep_minutes / ceiling}% + 5px)` }}>
                  {compactDuration(night.asleep_minutes, en).split(" ").map((part) => <span key={part}>{part}</span>)}
                </span>}
              </> : <span className="sleep-chart-missing" aria-hidden="true"/>}
              {labelDay && <span className="sleep-chart-date" aria-hidden="true">{compactDay(date)}</span>}
            </button>;
          })}
        </div>
      </div>
    </div>
  </div>;
}
