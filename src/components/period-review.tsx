"use client";

import { EventContext } from "./health-events";

import { useMemo, useState } from "react";
import { shiftMonth, calendarPeriod } from "../lib/calendar";
import { dayIndex, isDay, shiftDay } from "../lib/dates";
import type { Profile, Row } from "../lib/model";
import { number, whole } from "../lib/nutrition";
import { monthlyReview, recoveryReview, reviewNutrients, type ReviewRange } from "../lib/period-review";
import { sleepDuration } from "../lib/sleep";
import { stepHistory, type StepIndex } from "../lib/steps";
import { useHealthNights, type StepHistoryView } from "../lib/use-sleep";
import { formatWorkoutDuration } from "../lib/workout-analytics";
import { useLanguage } from "./language";

type ReviewProps = { rows: Row[]; profile: Profile; today: string; examples: boolean; auth: Parameters<typeof useHealthNights>[0] };

export function RecoveryReview({ rows, profile, today, auth, examples, steps }: ReviewProps & { steps: StepIndex }) {
  const { language } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [range, setRange] = useState<ReviewRange>(30);
  const from = range === "all" ? null : shiftDay(today, 1 - range);
  const { nights, status } = useHealthNights(auth, today, from, today, expanded, examples);
  const report = useMemo(() => expanded ? recoveryReview(rows, profile, nights, today, range, steps) : null,
    [expanded, rows, profile, nights, today, range, steps]);
  const unavailable = status === "loading" ? (en ? "Reading sleep and recovery records…" : "正在读取睡眠和恢复记录…")
    : status === "error" ? (en ? "Sleep and recovery records are unavailable." : "暂无法读取睡眠和恢复记录。")
    : (en ? "Sign in to include synced sleep and recovery." : "登录后可纳入同步的睡眠和恢复记录。");
  return <details className="card padded feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Training & recovery" : "训练与恢复分析"}</summary>
    {report && <div className="analytics-group">
      <div className="segments compact" role="group" aria-label={en ? "Analysis range" : "分析范围"}>
        {([30, 90, "all"] as const).map((value) => <button type="button" key={value} aria-pressed={range === value}
          onClick={() => setRange(value)}>{value === "all" ? (en ? "All time" : "全部") : en ? `${value} days` : `${value} 天`}</button>)}
      </div>
      <p className="fine">{en ? `${report.comparedDays}/${report.strengthDays} strength days comparable · ${report.recoveryDays} days with recovery readings`
        : `可比较力量训练 ${report.comparedDays}/${report.strengthDays} 天 · 有恢复指标 ${report.recoveryDays} 天`}</p>
      {status !== "ready" && <p className="fine" role="status">{unavailable}</p>}
      <dl className="review-table">
        {([
          [en ? "Previous night’s sleep and strength" : "前一晚睡眠与力量表现", report.sleep],
          [en ? "Prior 7-day deficit and strength" : "此前 7 天缺口与力量表现", report.deficit],
          [en ? "Prior 7-day protein and strength" : "此前 7 天蛋白质与力量表现", report.protein],
          [en ? "Main strength streak and resting heart rate" : "连续主要力量训练与静息心率", report.rhr],
          [en ? "Main strength streak and HRV" : "连续主要力量训练与 HRV", report.hrv],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt>
          <dd>{value.coefficient === null ? (en ? "No reliable estimate" : "暂不估计")
            : `r ${new Intl.NumberFormat(language, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }).format(value.coefficient)}`}
            <small>{en ? `${value.count} paired days` : `${value.count} 个配对日`}</small></dd></div>)}
        <div><dt>{en ? "Strength maintained after meeting / missing sleep goal" : "睡眠达标 / 未达标后的力量维持"}</dt>
          <dd>{report.met.days >= 4 && report.below.days >= 4 ? `${report.met.maintained}/${report.met.days} · ${report.below.maintained}/${report.below.days}`
            : en ? "Too few in each group" : "分组样本不足"}
            <small>{en ? `${report.met.days} / ${report.below.days} days` : `${report.met.days} / ${report.below.days} 天`}</small></dd></div>
      </dl>
      <EventContext rows={rows} from={report.from} through={today}/>
      <details className="fine"><summary>{en ? "How comparisons work" : "比较依据"}</summary>
        <p>{en ? "Strength changes compare the preceding session of the same exercise, equipment and load convention. Deficit and protein need at least three confirmed days in the preceding week. Streaks count consecutive main strength days. Light accessory work stays in the workout totals. Estimates need at least eight paired days and variation. Associations are descriptive and cannot establish cause."
          : "力量变化对照上一次相同动作、器械及计重口径的训练。缺口和蛋白质使用此前一周至少 3 天已确认记录。连续训练按主要力量训练日期计算。轻量辅助仍计入实际训练。相关估计至少需要 8 个配对日且指标有变化。结果仅描述关联，无法据此判断因果。"}</p>
      </details>
    </div>}
  </details>;
}

export function MonthlyReview({ rows, profile, today, auth, examples, stepHistory: steps }: ReviewProps & { stepHistory: StepHistoryView }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const selected = chosen ?? today.slice(0, 7);
  const month = selected + "-01";
  const previous = shiftMonth(month, -1);
  const { end } = calendarPeriod(month, "month", language);
  const { nights, status } = useHealthNights(auth, today, previous, end > today ? today : end, expanded, examples);
  const stepIndex = steps.byDay;
  const report = useMemo(() => expanded ? {
    current: monthlyReview(rows, profile, nights, month, today, stepIndex),
    prior: monthlyReview(rows, profile, nights, previous, today, stepIndex),
  } : null, [expanded, rows, profile, nights, month, previous, today, stepIndex]);
  const current = report?.current;
  const prior = report?.prior;
  const show = (n: number | null, suffix = "", round = false) => n === null ? "—" : `${(round ? whole : number).format(n)}${suffix}`;
  const minutes = (n: number | null) => n === null ? "—" : sleepDuration(Math.round(n), en);
  const hints: string[] = [];
  if (current && prior) {
    if (current.kg !== null && prior.kg !== null && current.weighIns >= 4 && prior.weighIns >= 4 && current.kg < prior.kg)
      hints.push(en ? `Average weight was ${number.format(prior.kg - current.kg)} kg lower than last month. Keep weighing under similar conditions.`
        : `本月均重比上月低 ${number.format(prior.kg - current.kg)} kg。下月继续在相近条件下称重。`);
    if (current.averages.protein.complete >= 5 && current.averages.protein.met * 2 < current.averages.protein.complete)
      hints.push(en ? "Protein fell short on most confirmed days. Include a familiar protein source in the meal where you typically log the least."
        : "已确认饮食日中，多数日的蛋白质未达标。可以在平时蛋白质最低的一餐加一份常吃的蛋白质食物。");
    if (current.sleepDays >= 5 && current.sleepMinutes !== null && profile.sleepGoalMinutes && current.sleepMinutes < profile.sleepGoalMinutes)
      hints.push(en ? "Average sleep fell below your target. Start by keeping a consistent wake time." : "平均睡眠低于个人目标。下月可以先固定起床时间。");
    if (!hints.length && current.weighIns < Math.min(4, current.elapsed) && current.elapsed >= 7)
      hints.push(en ? "A few weigh-ins under similar conditions would make next month’s trend easier to compare." : "下月可在相近条件下多称几次，方便比较趋势。");
  }
  return <details className="card padded feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Monthly health review" : "月度健康复盘"}</summary>
    {current && prior && <div className="analytics-group">
      <div className="review-controls">
        <label>{en ? "Month" : "月份"} <input type="month" value={selected} max={today.slice(0, 7)}
          onChange={(event) => { const value = event.target.value; if (isDay(value + "-01") && value <= today.slice(0, 7)) setChosen(value); }}/></label>
        <button type="button" className="text-link" onClick={() => setChosen(undefined)}>{en ? "This month" : "本月"}</button>
        <button type="button" className="text-link" onClick={() => setChosen(shiftMonth(today, -1).slice(0, 7))}>{en ? "Last month" : "上月"}</button>
      </div>
      <p className="fine">{en ? "Compares available records in the selected month with the preceding calendar month. Current month includes elapsed days only."
        : "对照所选月与前一个自然月的已有记录。本月只包含已到日期。"}</p>
      {status !== "ready" && <p className="fine" role="status">{status === "loading" ? (en ? "Reading sleep records…" : "正在读取睡眠记录…")
        : en ? "Synced sleep is unavailable in this view." : "暂无法读取同步睡眠。"}</p>}
      <EventContext rows={rows} from={prior.from} through={current.end}/>
      <div className="review-table-scroll">
        <table className="review-table monthly-review">
          <thead><tr><th scope="col">{en ? "Metric" : "指标"}</th><th scope="col">{calendarPeriod(current.from, "month", language).label}</th><th scope="col">{calendarPeriod(prior.from, "month", language).label}</th></tr></thead>
          <tbody>
            <tr><th scope="row">{en ? "Average weight" : "平均体重"}</th>{[current, prior].map((entry) => <td key={entry.from}>{show(entry.kg, " kg")}<small>{entry.weighIns}/{entry.elapsed}</small></td>)}</tr>
            <tr><th scope="row">{en ? "Difference from current weight goal" : "与当前目标体重之差"}</th>{[current, prior].map((entry) => <td key={entry.from}>{show(entry.toGoal, " kg")}</td>)}</tr>
            <tr><th scope="row">{en ? "Average estimated deficit" : "平均估算缺口"}</th>{[current, prior].map((entry) => <td key={entry.from}>{show(entry.deficit, " kcal", true)}<small>{entry.estimated}/{entry.elapsed}</small></td>)}</tr>
            <tr><th scope="row">{en ? "Deficit on comparable days" : "可比较日平均缺口"}</th>{[current, prior].map((entry) => <td key={entry.from}>{show(entry.confirmedDeficit, " kcal", true)}<small>{entry.comparable}/{entry.elapsed}</small></td>)}</tr>
            <tr><th scope="row">{en ? "Food coverage" : "饮食记录覆盖"}</th>{[current, prior].map((entry) => <td key={entry.from}>{entry.foodDays}/{entry.elapsed}</td>)}</tr>
            {reviewNutrients.map((key, index) => <tr key={key}><th scope="row">{t(["热量", "蛋白质", "碳水", "脂肪"][index])}</th>
              {[current, prior].map((entry) => { const metric = entry.averages[key]; return <td key={entry.from}>{show(metric.average, key === "kcal" ? " kcal" : " g", key === "kcal")}
                <small>{metric.complete ? (en ? `${metric.met}/${metric.complete} at goal` : `${metric.met}/${metric.complete} 达标`) : "—"}</small></td>; })}</tr>)}
            {(["strength", "basketball", "cardio"] as const).map((key, index) => <tr key={key}><th scope="row">
              {(en ? ["Strength", "Basketball", "Other cardio"] : ["力量训练", "篮球", "其他有氧"])[index]}</th>
              {[current, prior].map((entry) => { const { count, timed, minutes: duration } = entry.activity[key]; return <td key={entry.from}>
                {duration === null ? "—" : formatWorkoutDuration(duration, language)}<small>
                  {en ? `${count} logs` : `${count} 项记录`}{timed < count && ` · ${timed}/${count}`}</small></td>; })}</tr>)}
            <tr><th scope="row">{en ? "Logged / main strength / recovery load" : "实际 / 主要力量 / 有明显恢复负担"}</th>
              {[current, prior].map(({ from, trainingSessions: count }) => <td key={from}>{count.logged} / {count.main} / {count.recovery}</td>)}</tr>
            <tr><th scope="row">{en ? "Strength up / steady / down" : "可比较力量表现升 / 稳 / 降"}</th>{[current, prior].map((entry) => <td key={entry.from}>
              {entry.strength.up + entry.strength.steady + entry.strength.down ? `${entry.strength.up} / ${entry.strength.steady} / ${entry.strength.down}` : "—"}</td>)}</tr>
            <tr><th scope="row">{en ? "Average daily steps" : "平均每日步数"}<small>{en ? "Full days only" : "仅计算全天记录"}</small></th>
              {[current, prior].map((entry) => {
                if (steps.status !== "ready") return <td key={entry.from}>{steps.status === "loading" ? "…" : "—"}</td>;
                const history = stepHistory(steps.rows, entry.end, dayIndex(entry.end) - dayIndex(entry.from) + 1);
                return <td key={entry.from}>{show(history.average, en ? " steps" : " 步", true)}
                  <small>{en ? `${history.recorded}/${entry.elapsed} recorded · ${history.complete} full` :
                    `已记 ${history.recorded}/${entry.elapsed} 天 · 全天 ${history.complete} 天`}</small></td>;
              })}</tr>
            <tr><th scope="row">{en ? "Average sleep" : "平均睡眠"}</th>{[current, prior].map((entry) => <td key={entry.from}>{minutes(entry.sleepMinutes)}<small>{entry.sleepDays}/{entry.elapsed}</small></td>)}</tr>
            <tr><th scope="row">{en ? "Typical bedtime / wake time" : "典型入睡 / 起床时间"}</th>{[current, prior].map((entry) => <td key={entry.from}>
              {entry.bedtime && entry.wake ? `${entry.bedtime.typical} / ${entry.wake.typical}` : "—"}</td>)}</tr>
            <tr><th scope="row">{en ? "Average resting heart rate / HRV" : "平均静息心率 / HRV"}</th>{[current, prior].map((entry) => <td key={entry.from}>
              {show(entry.rhr, " bpm")} / {show(entry.hrv, " ms")}</td>)}</tr>
          </tbody>
        </table>
      </div>
      {hints.length > 0 && <section className="review-actions"><h3>{en ? "Next month" : "下月建议"}</h3><ul>{hints.map((hint) => <li key={hint}>{hint}</li>)}</ul></section>}
    </div>}
  </details>;
}
