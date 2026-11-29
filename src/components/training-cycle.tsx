"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { MUSCLES, MUSCLE_LABELS, type Profile, type Row } from "../lib/model";
import { DEMO_EDITION } from "../lib/public-config";
import { sleepDuration, type Night } from "../lib/sleep";
import { MAX_CHECK_IN_MINUTES, normalizeTrainingCycleSettings, recommendTraining, trainingCycle,
  type SaveTrainingCycle, type TrainingAdvice, type TrainingCheckIn, type TrainingCycle, type TrainingCycleAction,
  type TrainingCycleSettings, type TrainingCycleSlot } from "../lib/training-cycle";
import { useLanguage } from "./language";
import { Button, CardHead, ErrorText, Field, Icon, Modal } from "./ui";

export type { SaveTrainingCycle } from "../lib/training-cycle";

// Use the same muscle labels as the training log and keep a custom extra label intact.
function useCycleLabels() {
  const { language, t } = useLanguage();
  const en = language === "en";
  const copy = (zh: string, english: string) => en ? english : zh;
  const label = (slot: TrainingCycleSlot, custom?: string) => slot === "extra" ? custom || copy("加项", "Extra") : t(MUSCLE_LABELS[slot]);
  const muscles = (values: TrainingCycle["extraMuscles"]) => values.map((muscle) => t(MUSCLE_LABELS[muscle])).join(en ? ", " : "、");
  return { en, copy, label, muscles };
}

// Edit the order in a draft so a partial reorder never changes the live rotation.
function CycleOrderDialog({ cycle, onSave, close }: { cycle: TrainingCycle; onSave: SaveTrainingCycle; close: () => void }) {
  const { copy, label, muscles } = useCycleLabels();
  const formId = useId();
  const [order, setOrder] = useState(cycle.order);
  const [extraLabel, setExtraLabel] = useState(cycle.extraLabel ?? "");
  const [extraMuscles, setExtraMuscles] = useState(cycle.extraMuscles);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function move(index: number, offset: number) {
    setOrder((before) => {
      const next = [...before];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !extraMuscles.length) return;
    setBusy(true);
    setError("");
    try {
      await onSave((current) => ({ ...current, order, extraMuscles, extraLabel: extraLabel.trim() || undefined }));
      close();
    } catch { setError(copy("顺序保存失败，请重试。", "The order could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <Modal title={copy("编辑轮转", "Edit rotation")} close={close} footer={
    <Button type="submit" form={formId} variant="primary" icon="check" disabled={busy || !extraMuscles.length}>
      {busy ? copy("正在保存…", "Saving…") : copy("保存顺序", "Save order")}
    </Button>
  }>
    <form id={formId} className="form-stack" onSubmit={submit}>
      <ol className="cycle-editor-order" role="list">
        {order.map((slot, index) => <li key={slot}>
          <strong>{label(slot, extraLabel.trim())}</strong>
          <div className="inline-actions">
            <Button aria-label={copy(`上移${label(slot, extraLabel)}`, `Move ${label(slot, extraLabel)} up`)}
              disabled={busy || index === 0} onClick={() => move(index, -1)}>{copy("上移", "Up")}</Button>
            <Button aria-label={copy(`下移${label(slot, extraLabel)}`, `Move ${label(slot, extraLabel)} down`)}
              disabled={busy || index === order.length - 1} onClick={() => move(index, 1)}>{copy("下移", "Down")}</Button>
          </div>
        </li>)}
      </ol>
      <Field label={copy("加项名称（选填）", "Extra name (optional)")}>
        <input value={extraLabel} maxLength={48} onChange={(event) => setExtraLabel(event.target.value)}
          placeholder={copy("例如手臂与核心", "For example, arms and core")}/>
      </Field>
      <fieldset className="cycle-editor-muscles">
        <legend className="field">{copy("算作加项的肌群", "Muscles that count as extra work")}</legend>
        <div className="cycle-muscle-options">
          {MUSCLES.map((muscle) => <label className="checkbox" key={muscle}>
            <input type="checkbox" checked={extraMuscles.includes(muscle)} onChange={(event) => {
              const checked = event.target.checked;
              setExtraMuscles((before) => checked ? [...before, muscle] : before.filter((value) => value !== muscle));
            }}/>{muscles([muscle])}
          </label>)}
        </div>
        {!extraMuscles.length && <p className="fine">{copy("请选择至少一个肌群。", "Choose at least one muscle group.")}</p>}
        {extraMuscles.some((muscle) => muscle !== "arms" && muscle !== "core") && <p className="fine">
          {copy("与主项重叠的肌群会先计入主项。轮到加项时可单独练这组肌群。",
            "A muscle shared with a main slot counts toward that slot first. Train it on its own when the extra is due.")}
        </p>}
      </fieldset>
      <ErrorText>{error}</ErrorText>
    </form>
  </Modal>;
}

// The Training page exposes the live rotation and private controls.
export function TrainingCyclePanel({ rows, today, settings, onSave }: {
  rows: Row[]; today: string; settings?: TrainingCycleSettings; onSave?: SaveTrainingCycle;
}) {
  const { copy, label, muscles } = useCycleLabels();
  const save = DEMO_EDITION ? undefined : onSave;
  const cycle = useMemo(() => trainingCycle(rows, today, DEMO_EDITION ? undefined : settings), [rows, settings, today]);
  const [dialog, setDialog] = useState<"edit" | "reset" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const next = label(cycle.next, cycle.extraLabel);

  async function act(kind: "skip" | "reset") {
    if (!save || busy) return;
    const base = { day: today, time: Date.now() };
    const action: TrainingCycleAction = kind === "skip" ? { ...base, kind, slot: cycle.next } : { ...base, kind };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await save((current) => normalizeTrainingCycleSettings({ ...current, actions: [...(current?.actions ?? []), action] }) ?? {});
      setDialog(null);
      setNotice(kind === "skip" ? copy(`已跳过${next}。`, `Skipped ${next}.`) : copy("新一轮已开始。", "Started a new round."));
    } catch { setError(copy("轮转保存失败，请重试。", "The rotation could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <section className="card padded cycle-panel">
    <CardHead title={copy("力量训练轮转", "Strength rotation")} icon="lift"/>
    <div className="cycle-next" aria-live="polite">
      <div><p className="fine">{cycle.roundComplete ? copy("本轮结束 · 下轮第一项", "Round finished · next up") : copy("下一项", "Next up")}</p>
        <strong>{next}</strong>{cycle.next === "extra" && <small>{copy("可选", "Optional")}</small>}</div>
      {cycle.example && <span className="fine">{copy("根据示例训练", "Based on sample workouts")}</span>}
    </div>
    <ol className="cycle-slots" role="list" aria-label={copy("轮转进度", "Rotation progress")}>
      {cycle.slots.map(({ slot, progress }) => {
        const current = cycle.next === slot;
        const status = progress?.status === "done" ? copy("已练", "Done") : progress?.status === "skipped" ? copy("已跳过", "Skipped")
          : current ? copy("下一项", "Next") : copy("待练", "Pending");
        return <li key={slot} aria-current={current && !cycle.roundComplete ? "step" : undefined}>
          <strong>{label(slot, cycle.extraLabel)}</strong>
          <small>{status}{progress && <> · <time dateTime={progress.day}>{progress.day.slice(5)}</time></>}</small>
        </li>;
      })}
    </ol>
    <p className="fine cycle-help">{copy(`按力量记录推进。休息、篮球和有氧可穿插安排。加项为 ${muscles(cycle.extraMuscles)}。`,
      `Strength logs move the rotation forward. Fit rest, basketball and cardio between sessions. Extra work covers ${muscles(cycle.extraMuscles)}.`)}</p>
    {save && <div className="inline-actions wrap cycle-actions">
      <Button icon="edit" onClick={() => setDialog("edit")} disabled={busy}>{copy("编辑轮转", "Edit rotation")}</Button>
      <Button onClick={() => void act("skip")} disabled={busy}>{copy("跳过本项", "Skip next")}</Button>
      <Button variant="quiet" onClick={() => { setError(""); setDialog("reset"); }} disabled={busy}>{copy("重开一轮", "Start a new round")}</Button>
    </div>}
    {notice && <p className="fine" role="status">{notice}</p>}
    {dialog !== "reset" && <ErrorText>{error}</ErrorText>}
    {dialog === "edit" && save && <CycleOrderDialog cycle={cycle} onSave={save} close={() => setDialog(null)}/>}
    {dialog === "reset" && <Modal title={copy("重开一轮", "Start a new round")} close={() => setDialog(null)} footer={
      <Button variant="primary" disabled={busy} onClick={() => void act("reset")}>
        {busy ? copy("正在保存…", "Saving…") : copy("确认重开", "Start round")}
      </Button>
    }>
      <p>{copy(`从${label(cycle.order[0], cycle.extraLabel)}重新开始轮转。`, `The rotation restarts with ${label(cycle.order[0], cycle.extraLabel)}.`)}</p>
      <ErrorText>{error}</ErrorText>
    </Modal>}
  </section>;
}

// Store each optional check-in on its selected date alongside the private profile.
function CheckInForm({ day, before, onSave, close }: { day: string; before: TrainingCheckIn; onSave: SaveTrainingCycle; close: () => void }) {
  const { copy } = useCycleLabels();
  const [fatigue, setFatigue] = useState<NonNullable<TrainingCheckIn["fatigue"]> | "">(before.fatigue ?? "");
  const [condition, setCondition] = useState<NonNullable<TrainingCheckIn["condition"]> | "">(before.condition ?? "");
  const [minutes, setMinutes] = useState(before.minutes?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const checkIn: TrainingCheckIn = { fatigue: fatigue || undefined, condition: condition || undefined,
      minutes: minutes === "" ? undefined : Number(minutes) };
    setBusy(true);
    setError("");
    try {
      await onSave((current) => {
        const checkIns = { ...current?.checkIns };
        if (checkIn.fatigue || checkIn.condition || checkIn.minutes !== undefined) checkIns[day] = checkIn;
        else delete checkIns[day];
        return normalizeTrainingCycleSettings({ ...current, checkIns }) ?? {};
      });
      close();
    } catch { setError(copy("状态保存失败，请重试。", "Your check-in could not be saved. Try again.")); }
    finally { setBusy(false); }
  }

  return <form className="cycle-check-in" onSubmit={submit}>
    <div className="form-grid">
      <Field label={copy("疲劳程度（选填）", "Fatigue (optional)")}>
        <select value={fatigue} onChange={(event) => setFatigue(event.target.value as typeof fatigue)}>
          <option value="">{copy("未填写", "Unspecified")}</option>
          <option value="low">{copy("低", "Low")}</option>
          <option value="moderate">{copy("中", "Moderate")}</option>
          <option value="high">{copy("高", "High")}</option>
        </select>
      </Field>
      <Field label={copy("身体状态（选填）", "How you feel (optional)")}>
        <select value={condition} onChange={(event) => setCondition(event.target.value as typeof condition)}>
          <option value="">{copy("未填写", "Unspecified")}</option>
          <option value="normal">{copy("状态正常", "Feeling normal")}</option>
          <option value="sore">{copy("有些酸痛", "Some soreness")}</option>
          <option value="unwell">{copy("身体不适", "Feeling unwell")}</option>
        </select>
      </Field>
      <Field label={copy("可用时间（分钟，选填）", "Time available (minutes, optional)")}>
        <input type="number" min={0} max={MAX_CHECK_IN_MINUTES} step={1} inputMode="numeric" value={minutes}
          placeholder={copy("例如 40", "For example, 40")} onChange={(event) => setMinutes(event.target.value)}/>
      </Field>
    </div>
    <div className="inline-actions wrap">
      <Button type="submit" variant="primary" disabled={busy}>{busy ? copy("正在保存…", "Saving…") : copy("保存状态", "Save check-in")}</Button>
      <Button variant="quiet" disabled={busy} onClick={close}>{copy("取消", "Cancel")}</Button>
      <span className="fine">{copy("0 分钟表示当天没时间。", "Use 0 for a day with no time to train.")}</span>
    </div>
    <ErrorText>{error}</ErrorText>
  </form>;
}

// Show dates and sample coverage behind the short recommendation.
function RecommendationEvidence({ result }: { result: TrainingAdvice }) {
  const { en, copy, muscles } = useCycleLabels();
  const { t } = useLanguage();
  const { week, month, muscleDates, basketball, cardio, workload, sleep, nutrition } = result.evidence;
  const fmt = new Intl.NumberFormat(en ? "en-US" : "zh-CN", { maximumFractionDigits: 1 });
  const strengthDays = copy(`近 7 天 ${week} 天 · 近 30 天 ${month} 天`, `${week} days in the last 7 · ${month} in the last 30`);
  const metric = (name: string, value: ReactNode) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>;
  const date = (value: string | null) => value ? <time dateTime={value}>{value}</time> : copy("暂无记录", "No log");
  const vital = (entry: TrainingAdvice["evidence"]["sleep"]["heartRate"], unit: string) => entry
    ? copy(`${fmt.format(entry.value)} ${unit} · 个人基线 ${fmt.format(entry.baseline)}（${entry.nights} 晚）`,
      `${fmt.format(entry.value)} ${unit} · baseline ${fmt.format(entry.baseline)} (${entry.nights} nights)`)
    : copy("对比数据不足", "Too few readings to compare");
  const food = nutrition.selected;
  const amount = (intake: number, target?: number) => `${intake.toFixed(0)}${target === undefined ? "" : ` / ${target.toFixed(0)}`}`;

  return <details className="health-disclosure cycle-evidence">
    <summary><Icon name="down" size={14}/>{copy("训练建议依据", "Training evidence")}</summary>
    <dl className="cycle-evidence-grid">
      {metric(copy("力量训练日", "Strength days"), strengthDays)}
      {[...new Set([...result.target, ...(result.alternate ? [result.alternate] : [])])].map((muscle) => {
        const recorded = muscleDates[muscle];
        return metric(copy(`${muscles([muscle])}上次训练`, `Last ${muscles([muscle]).toLowerCase()} session`),
          <>{date(recorded.last)}<small>{copy(`近 7 天 ${recorded.week} 天 · 近 30 天 ${recorded.month} 天`,
            `${recorded.week} days in the last 7 · ${recorded.month} in the last 30`)}</small></>);
      })}
      {metric(copy("近 7 天已记录的正式组", "Logged working sets in the last 7 days"), workload.recent.sets === null
        ? copy("暂无记录", "No log") : <>{workload.recent.sets}{workload.recent.volume !== null &&
          <small>{copy("已记录负重训练量", "Logged load volume")} {fmt.format(workload.recent.volume)} kg × {copy("次数", "reps")}</small>}</>)}
      {workload.weaker && metric(copy("近期同动作表现下降", "Recent dip on the same exercise"), t(workload.weaker))}
      {metric(copy("当天睡眠", "Sleep that day"), <>{sleep.minutes === null ? copy("暂无记录", "No log") : sleepDuration(Math.round(sleep.minutes), en)}
        <small>{copy(`近 7 天记录 ${sleep.recorded} 晚`, `${sleep.recorded} nights logged in the last 7`)}</small></>)}
      {metric(copy("静息心率", "Resting heart rate"), vital(sleep.heartRate, "bpm"))}
      {metric("HRV", vital(sleep.hrv, "ms"))}
      {metric(copy("最近篮球", "Last basketball"), date(basketball))}
      {metric(copy("最近有氧", "Last cardio"), date(cardio))}
      {metric(copy("可对照的饮食", "Food logged against a saved target"), <>{copy(`近 7 天 ${nutrition.count} 天`, `${nutrition.count} days in the last 7`)}
        {food && <small>{food.complete ? copy("当日已确认", "Confirmed that day") : copy("当天已记录", "Logged that day")} ·
          {` ${amount(food.intake.kcal, food.target?.kcal)} kcal · ${copy("蛋白质", "protein")} ${amount(food.intake.protein, food.target?.protein)} g`}</small>}</>)}
    </dl>
  </details>;
}

// Keep the recommendation inside the existing Health advice card.
export function TrainingRecommendation({ rows, profile, nights, day, today, demoSleep, sleepCurrent, onSave }: {
  rows: Row[]; profile: Profile; nights: Night[]; day: string; today: string; demoSleep?: boolean; sleepCurrent?: boolean; onSave?: SaveTrainingCycle;
}) {
  const { copy, label, muscles } = useCycleLabels();
  const checkInId = useId();
  const [editing, setEditing] = useState(false);
  const result = useMemo(() => recommendTraining({ rows, profile, nights, day, today, demoSleep, sleepCurrent }),
    [rows, profile, nights, day, today, demoSleep, sleepCurrent]);
  const next = label(result.cycle.next, result.cycle.extraLabel);
  const extraMuscles = muscles(result.target);
  const nextLabel = result.cycle.next === "extra" ? copy(`${next}（${extraMuscles}）`, `${next} (${extraMuscles})`) : next;
  const hasNoTime = result.checkIn.minutes === 0;
  const title = {
    completed: copy("力量已记录，接下来留给恢复", "Strength logged. Leave the rest for recovery."),
    rest: hasNoTime ? copy("今天留给休息", "Take a rest day") : copy("先安排休息或轻度恢复", "Prioritize rest or easy recovery"),
    light: copy(`轻量练${nextLabel}或休息`, `Keep ${nextLabel} light or rest`),
    conditional: result.light ? copy(`状态允许时可轻量练${nextLabel}`, `Keep ${nextLabel} light if you feel recovered`) :
      copy(`状态允许时可练${nextLabel}`, `Train ${nextLabel} if you feel recovered`),
    strength: result.alternate ? copy("今天可优先练腿", "Put legs first today") :
      copy(`按轮转练${nextLabel}`, `Follow your rotation with ${nextLabel}`),
  }[result.advice];
  const details = {
    completed: copy(`下次力量训练轮到${nextLabel}。`, `${nextLabel} is next for strength training.`) +
      (result.optionalCardio ? copy("如果还有时间和精力，可选轻松步行或骑车。", " An easy walk or ride is optional if you still feel up to it.") : ""),
    rest: hasNoTime ? copy(`下次有时间再练${nextLabel}。`, `Pick up with ${nextLabel} when you have time.`) :
      copy(`下次状态恢复后接着练${nextLabel}。`, `Pick up with ${nextLabel} when you feel recovered.`),
    light: copy("从熟悉动作开始，减组或减负荷。", "Choose familiar exercises and reduce sets or load."),
    conditional: result.checkIn.minutes === undefined && result.checkIn.fatigue === undefined
      ? copy("疲劳程度和可用时间未知。时间少或感觉累时，轻量活动或休息。", "Time and fatigue are unknown. Choose easy activity or rest if time is tight or you feel tired.")
      : result.checkIn.minutes === undefined ? copy("可用时间未知。时间少时，轻量活动或休息。", "Time is unknown. Choose easy activity or rest if time is tight.")
        : copy("疲劳程度未知。按当天体感决定训练量。", "Fatigue is unknown. Use how you feel to choose how much to do."),
    strength: result.alternate ? copy(`近期腿部记录较少。练完可按轮转接着练${nextLabel}。`,
      `Few recent leg sessions are logged. You can pick up with ${nextLabel} next time.`) :
      copy("用熟悉的动作和负荷，按有空的时间安排。", "Use familiar exercises and loads in the time you have."),
  }[result.advice];
  const reasonLabels: Record<TrainingAdvice["reasons"][number], string> = {
    fatigue: copy("已填疲劳程度", "Reported fatigue"),
    condition: copy("已填身体状态", "Reported physical condition"),
    "no-time": copy("没留训练时间", "No training time available"),
    "short-time": copy("可用时间短", "Short time available"),
    sleep: copy("睡眠比参考时长短", "Sleep below your reference"),
    "resting-heart-rate": copy("静息心率高于近期基线", "Resting heart rate above baseline"),
    hrv: copy("HRV 低于近期基线", "HRV below baseline"),
    "same-muscle": copy("目标肌群昨天练过", "Target muscle trained yesterday"),
    basketball: copy("近期有篮球", "Recent basketball"),
    cardio: copy("近期有较长或较强的有氧", "Recent lengthy or vigorous cardio"),
    frequency: copy("近 7 天训练较密", "Recent training days are close together"),
    workload: copy("近 7 天记录组数增加", "More working sets recorded this week"),
    performance: copy("同动作近期表现下降", "Recent dip on a repeated exercise"),
    nutrition: copy("近期确认饮食低于计划", "Several confirmed food days below target"),
  };
  const completed = [result.completed.strength && (result.completed.muscles.length
    ? copy(`力量（${muscles(result.completed.muscles)}）`, `Strength (${muscles(result.completed.muscles)})`) : copy("力量", "Strength")),
  result.completed.basketball && copy("篮球", "Basketball"), result.completed.cardio && copy("有氧", "Cardio")].filter(Boolean).join(" · ");
  const checkInAvailable = !!onSave && !DEMO_EDITION && !demoSleep;

  return <section className="cycle-recommendation">
    <div className="cycle-recommendation-head">
      <div><h3>{result.day === today ? copy("今日训练与恢复", "Training and recovery today") : copy("当日训练与恢复", "Training and recovery")}</h3>
        {result.day !== today && <time className="fine" dateTime={result.day}>{result.day}</time>}</div>
      {checkInAvailable && <Button variant="quiet" className="cycle-check-in-toggle" aria-expanded={editing} aria-controls={checkInId}
        onClick={() => setEditing((open) => !open)}>{copy("更新状态", "Update check-in")}</Button>}
    </div>
    <div aria-live="polite" className="cycle-advice-summary">
      <strong>{title}</strong>
      <p>{details}</p>
      {completed && <p className="fine">{copy("当天已记录", "Logged that day")} · {completed}</p>}
      {result.reasons.length > 0 && result.advice !== "completed" &&
        <p className="fine">{result.reasons.map((reason) => reasonLabels[reason]).join(" · ")}</p>}
      {result.example && <p className="fine">{copy("根据示例记录", "Based on sample records")}</p>}
    </div>
    {checkInAvailable && <div id={checkInId} hidden={!editing}>
      {editing && <CheckInForm key={`${result.day}:${result.checkIn.fatigue}:${result.checkIn.condition}:${result.checkIn.minutes}`} day={result.day}
        before={result.checkIn} onSave={onSave} close={() => setEditing(false)}/>}
    </div>}
    <RecommendationEvidence result={result}/>
  </section>;
}
