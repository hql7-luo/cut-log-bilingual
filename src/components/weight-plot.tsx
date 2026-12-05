import { useLanguage } from "./language";
import { chartAxis } from "../lib/chart-axis";
import { useId } from "react";
import { compactDay, dayIndex, shiftDay } from "../lib/dates";
import { rollingWeights, type WeighIn } from "../lib/trends";
import { Empty } from "./ui";

export function WeightPlot({ rows, today, days, large = false }: { rows: WeighIn[]; today: string; days: number; large?: boolean }) {
  const { t, language } = useLanguage();
  const id = useId().replace(/:/g, "");
  const first = shiftDay(today, -(days - 1));
  const points = rows.filter(({ day }) => day >= first && day <= today);
  if (points.length === 0) return <Empty icon="scale" title={t("记录体重后，这里会显示趋势。")}/>;
  const smooth = rollingWeights(rows).filter(({ day }) => day >= first && day <= today);
  const values = [...points, ...smooth].map((point) => point.kg);
  const { min: lo, max: hi, ticks } = chartAxis(Math.min(...values) - .2, Math.max(...values) + .2, .5, 3);
  const width = large ? 740 : 420;
  const height = large ? 225 : 143;
  const left = 0, right = width, top = 12, bottom = height - 13;
  const x = (day: string) => left + (right - left) * (dayIndex(day) - dayIndex(first)) / (days - 1);
  const y = (kg: number) => bottom - (bottom - top) * (kg - lo) / (hi - lo);
  const line = (list: WeighIn[]) => list.map(({ day, kg }, index) => `${index ? "L" : "M"}${x(day)},${y(kg)}`).join(" ");
  const dateMarks = [first, shiftDay(first, Math.round((days - 1) / 2)), today];
  const latest = points.at(-1)!;
  return <div className={`weight-plot ${large ? "plot-large" : ""}`}>
    <div className="weight-plot-y" aria-hidden="true">
      {ticks.map((kg) => <span key={kg} style={{ top: `${y(kg) / height * 100}%` }}>{kg}</span>)}
    </div>
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t`过去 ${days} 天体重趋势，最新 ${latest.kg} 公斤`}>
      <defs><linearGradient id={`shade${id}`} x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stopColor="var(--accent)" stopOpacity=".12"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/>
      </linearGradient></defs>
      {ticks.map((kg) => <path key={kg} className="plot-grid" d={`M${left},${y(kg)}H${right}`}/>)}
      {points.length > 1 && <path d={`${line(points)} L${x(latest.day)},${bottom} L${x(points[0].day)},${bottom} Z`} fill={`url(#shade${id})`}/>}
      <path className="plot-actual" d={line(points)}/>
      {smooth.length > 1 && <path className="plot-average" d={line(smooth)}/>}
      {points.map(({ day, kg }) => <circle className="weight-plot-point" data-selected={day === latest.day} key={day} cx={x(day)} cy={y(kg)} r={day === latest.day ? 4.3 : 2.5} fill="var(--accent)">
        <title>{compactDay(day, language)} · {kg} kg</title>
      </circle>)}
    </svg>
    <div className="weight-plot-dates" aria-hidden="true">{dateMarks.map((day) => <span key={day}>{compactDay(day, language)}</span>)}</div>
    {smooth.length > 1 && <div className="chart-legend weight-plot-legend"><span>{t("实际体重")}</span><span>{t("7 日滚动平均")}</span></div>}
  </div>;
}
