import { useLanguage } from "./language";
import { MEALS, MEAL_LABELS, MUSCLE_LABELS, WORKOUT_LABELS, workoutMuscles,
  type LogRow, type Meal, type Profile, type Row, type Workout } from "../lib/model";
import { foodTotals, MACROS, NUTRIENT_LABEL, number, portionText, sourceLabel, sum, whole } from "../lib/nutrition";
import type { CalendarDayStats } from "../lib/calendar";
import { compactDay } from "../lib/dates";
import { estimateWorkoutEnergy, type WorkoutEnergy } from "../lib/energy";
import { dualWeight, loadNames, workoutStrength } from "../lib/strength";
import { translate, type Language } from "../lib/locale";
import { trend } from "../lib/trends";
import { BalanceAverages, balanceKind, energyCopy, EnergyMeasures, historyBalance, IntakeSuggestion, intakeStatus } from "./energy-balance";
import { Button, CardHead, Empty, Icon, IconButton, type IconName } from "./ui";
import { WeightPlot } from "./weight-plot";
import { WorkoutMeasurementsSummary } from "./workout-measurements";

const mealIcons: Record<Meal, IconName> = { breakfast: "coffee", lunch: "bowl", dinner: "moon", snack: "snack" };

// Keep nutrition labels consistent across the overview and calendar.
export const nutritionCopy = {
  zh: {
    budgetLeft: "摄入预算剩余", overBudget: "超出摄入预算",
    foodNeedsReview: "请补齐食物的营养数据。",
    foodReview: "饮食完整性设置", optional: "记完当天饮食后可确认记全。这些记录用于消耗校准。",
    mark: "确认饮食记全", reopen: "取消记全标记", savedTarget: "当天保存的目标", currentTarget: "目标按当前设置计算",
    profile: "填写个人资料以估算消耗",
    formula: "日常消耗（公式估算）", calibration: "日常消耗（已校准）",
    liveNote: "日常消耗按当天经过的时间累积。完成的训练按额外消耗计入一次。",
    addedEnergy: "训练额外消耗", unknownEnergy: "暂无消耗估算", trainingEmpty: "当天没有训练记录。",
    defaultWeight: "使用设置中的体重", energyBasis: "查看估算依据",
    basis: { override: "手动修正", pace: "速度或距离 · MET", treadmill: "跑步机速度与坡度 · ACSM", grade: "坡度 · MET",
      intensity: "所填强度 · MET", default: "默认强度 · MET" },
  },
  en: {
    budgetLeft: "Intake budget left", overBudget: "Over intake budget",
    foodNeedsReview: "Fill in the missing food nutrition values.",
    foodReview: "Food log completeness", optional: "Once all food is logged, you can mark the day complete for burn calibration.",
    mark: "Mark food complete", reopen: "Reopen food log", savedTarget: "Goal saved for this date", currentTarget: "Goal based on current settings",
    profile: "Fill in your profile to estimate burn",
    formula: "Daily baseline (formula estimate)", calibration: "Daily baseline (calibrated)",
    liveNote: "Baseline burn accrues through the day. Each completed workout adds its extra burn once.",
    addedEnergy: "Extra workout burn", unknownEnergy: "Burn unavailable", trainingEmpty: "No workouts logged for this date.",
    defaultWeight: "Using profile weight", energyBasis: "How burn is estimated",
    basis: { override: "Manual correction", pace: "Speed or distance · MET", treadmill: "Treadmill speed and grade · ACSM", grade: "Grade · MET",
      intensity: "Logged intensity · MET", default: "Default intensity · MET" },
  },
};

export function FoodList({ rows, onEdit, onDelete, onCopy, mealHeading: MealHeading = "h3" }: {
  rows: LogRow<"food">[]; onEdit?: (entry: LogRow<"food">) => void;
  onDelete?: (entry: LogRow<"food">) => void; onCopy?: (meal: Meal, items: LogRow<"food">[]) => void;
  mealHeading?: "h3" | "h4";
}) {
  const { language, t } = useLanguage();
  return <div className="meal-groups">{MEALS.map((meal) => {
    const items = rows.filter((row) => row.payload.meal === meal).sort((a, b) => a.payload.time - b.payload.time);
    if (!items.length) return null;
    const computed = items.flatMap(({ payload }) => foodTotals(payload)?.total ?? []);
    const total = computed.length ? sum(computed) : null;
    return <section className="meal-group" key={meal}>
      <div className="meal-heading">
        <span className={`tile-icon meal-${meal}`}><Icon name={mealIcons[meal]} size={18}/></span>
        <MealHeading>{t(MEAL_LABELS[meal])}</MealHeading>
        <span className="meal-kcal" title={computed.length < items.length ? nutritionCopy[language].foodNeedsReview : undefined}>
          {total ? <>{whole.format(total.kcal)} <small>kcal</small>{computed.length < items.length ? " *" : ""}</> : "—"}
        </span>
        {onCopy && <IconButton icon="copy" label={t`复制${t(MEAL_LABELS[meal])}到今天`} onClick={() => onCopy(meal, items)}/>}
      </div>
      {items.map((row) => {
        const entry = row.payload;
        const total = foodTotals(entry);
        const name = t(entry.name);
        const description = <><strong>{name}</strong>
          <span>{portionText(entry, language)}{entry.estimatedPortion || entry.spec?.source === "estimate" ? ` ${t("· 估算")}` : ""}</span></>;
        return <div className="log-line" key={row.id}>
          {onEdit ? <button type="button" className="log-name" onClick={() => onEdit(row)} aria-label={t`编辑 ${name}`}>
            {description}
          </button> : <div className="log-name">{description}</div>}
          <span className="line-kcal" title={`${t(sourceLabel(entry))}${total?.bounds ? ` · ${whole.format(total.bounds.low.kcal)}–${whole.format(total.bounds.high.kcal)} kcal` : ""}`}>
            {total ? whole.format(total.total.kcal) : "—"}
          </span>
          {onDelete && <IconButton icon="trash" label={t`删除 ${name}`} onClick={() => onDelete(row)}/>}
        </div>;
      })}
    </section>;
  })}</div>;
}

function workoutTitle(workout: Workout, language: Language) {
  const label = (workout.kind === "other" && workout.activityName) || translate(language, WORKOUT_LABELS[workout.kind]);
  const groups = workoutMuscles(workout).map((muscle) => translate(language, MUSCLE_LABELS[muscle]));
  return workout.kind === "strength" && groups.length ? `${groups.join(" / ")} · ${label}` : label;
}

export function WorkoutList({ rows, onEdit, onDelete, showDetails = false, showStrengthDetails = false, energyWeight }: {
  rows: LogRow<"workout">[]; onEdit?: (entry: LogRow<"workout">) => void;
  onDelete?: (entry: LogRow<"workout">) => void; showDetails?: boolean; showStrengthDetails?: boolean; energyWeight?: number;
}) {
  const { language, t } = useLanguage();
  const copy = nutritionCopy[language];
  return <div className="workout-list">{rows.map((row) => {
    const workout = row.payload;
    const title = workoutTitle(workout, language);
    const subtitle = workout.minutes ? t`${workout.minutes} 分钟` : "";
    const details = showStrengthDetails && workout.strengthDetails !== undefined ? workoutStrength(workout) : [];
    const description = <><strong>{title}</strong>{(subtitle || !showDetails) && <span>{subtitle || t("已记录")}</span>}</>;
    const energy = energyWeight === undefined ? null : estimateWorkoutEnergy(workout, energyWeight);
    return <div className="workout-entry" key={row.id}>
      <div className="workout-line">
        <span className="tile-icon ink-lime"><Icon name={workout.kind === "strength" ? "lift" : workout.kind === "basketball" ? "ball" : "pulse"} size={18}/></span>
        {onEdit ? <button type="button" className="log-name" onClick={() => onEdit(row)} aria-label={t`编辑 ${title}`}>
          {description}
        </button> : <div className="log-name">{description}</div>}
        {energy && <div className="workout-energy">
          <strong>{energy.extraKcal === null ? "—" : `+${whole.format(energy.extraKcal)} kcal`}</strong>
          <small>{energy.basis ? copy.basis[energy.basis] : copy.unknownEnergy}</small>
        </div>}
        {onDelete && <IconButton icon="trash" label={t`删除 ${title}`} onClick={() => onDelete(row)}/>}
      </div>
      {showDetails && !details.length && workout.exercises.length > 0 && <ul className="workout-exercises">
        {workout.exercises.map((exercise, index) => <li key={`${exercise.name}-${index}`}>
          <strong>{t(exercise.name)}</strong>
          <span>{exercise.weight > 0 && `${showStrengthDetails ? dualWeight(exercise.weight, exercise.unit) : `${number.format(exercise.weight)} ${exercise.unit}`} · `}
            {t`${exercise.sets} 组 × ${exercise.reps} 次`}</span>
        </li>)}
      </ul>}
      {details.length > 0 && <div className="workout-set-summary">
        {details.map((move, index) => <div key={move.exerciseId + ":" + index}>
          <strong>{t(move.name)}</strong>
          <small>{[loadNames[move.mode][language === "en" ? 1 : 0], t(move.variant)].filter(Boolean).join(" · ")}</small>
          <ul aria-label={language === "en" ? "Recorded sets" : "已记录的组"}>
            {move.sets.map((set, setIndex) => <li key={setIndex}>
              {set.warmup && <span className="fine">{language === "en" ? "Warm-up" : "热身"} · </span>}
              {move.mode !== "bodyweight" && set.weight !== null && `${dualWeight(set.weight, set.unit)} × `}
              {t`${set.reps} 次`}
              {set.note && <small className="fine"> · {set.note}</small>}
            </li>)}
          </ul>
        </div>)}
      </div>}
      {showDetails && <WorkoutMeasurementsSummary workout={workout}/>}
      {showDetails && workout.note && <p className="workout-note">{workout.note}</p>}
    </div>;
  })}</div>;
}

// Completion is optional for estimates and can be confirmed when the day's food is fully logged.
export function DailyBalanceStatus({ day, onFoodComplete, showBurnStatus = true }: {
  day: CalendarDayStats; onFoodComplete?: (complete: boolean) => void; showBurnStatus?: boolean;
}) {
  const { language } = useLanguage();
  const copy = nutritionCopy[language];
  const status = intakeStatus(day, language);
  const canComplete = day.kcal !== null && day.uncomputedFood === 0;
  const needsDuration = showBurnStatus && Boolean(day.energy?.unestimatedWorkouts);
  return <>
    <p className="fine">{status}{needsDuration && ` · ${energyCopy[language].trainingPartial}`}</p>
    {onFoodComplete && (day.foodMarked || canComplete) && <details className="energy-breakdown">
      <summary>{copy.foodReview}</summary>
      <p className="fine">{copy.optional}</p>
      <Button variant="quiet" onClick={() => onFoodComplete(!day.foodMarked)}>{day.foodMarked ? copy.reopen : copy.mark}</Button>
    </details>}
    {showBurnStatus && day.expenditure === null && <a className="text-link" href="#settings">{copy.profile}</a>}
  </>;
}

// Explain the same training assumptions on the overview and the calendar.
export function TrainingEstimateNotes({ day, isToday, expanded = false }: {
  day: CalendarDayStats; isToday: boolean; expanded?: boolean;
}) {
  const { language, t } = useLanguage();
  const { energy, weight, weightDay } = day;
  if (!energy) return null;
  const copy = nutritionCopy[language];
  const byMode = (detail: WorkoutEnergy, index: number) => <div key={index}>
    <dt>{t(WORKOUT_LABELS[detail.kind])}{detail.minutes !== null && <> · {t`${detail.minutes} 分钟`}</>}
      {detail.basis && <small>{copy.basis[detail.basis]}{detail.met && !detail.referenceCode?.startsWith("ACSM") ? ` ${number.format(detail.met)}` : ""}</small>}
    </dt>
    <dd>{detail.extraKcal === null ? "—" : `+${whole.format(detail.extraKcal)} kcal`}
      {detail.grossKcal !== null && <small>{language === "en" ? "Gross" : "运动总消耗"} {whole.format(detail.grossKcal)} kcal</small>}
    </dd>
  </div>;
  return <>
    {(energy.baseline !== null || energy.workoutDetails.length > 0) && <details className="energy-breakdown" open={expanded || undefined}>
      <summary>{copy.energyBasis}</summary>
      <dl>
        {energy.baseline !== null && <div><dt>{energy.source === "calibrated" ? copy.calibration : copy.formula}</dt>
          <dd>{whole.format(energy.baseline)} kcal</dd></div>}
        {energy.workoutDetails.map(byMode)}
      </dl>
      <p className="fine">{weightDay ? t`${compactDay(weightDay)} 实测` : copy.defaultWeight} · {number.format(weight)} kg</p>
      {isToday && <p className="fine">{copy.liveNote}</p>}
    </details>}
  </>;
}

function Budget({ day, rows, records, profile, today, onFoodComplete }: {
  day: CalendarDayStats; rows: LogRow<"food">[]; records: Row[]; profile: Profile; today: string; onFoodComplete: (complete: boolean) => void;
}) {
  const { language, t } = useLanguage();
  const copy = nutritionCopy[language];
  const copyEnergy = energyCopy[language];
  const isToday = day.day === today;
  const { nutritionTarget: target } = day;
  const consumed = day.nutritionIntake;
  const left = consumed && target ? target.kcal - consumed.kcal : null;
  const overBudget = left !== null && left < 0;
  const estimated = rows.some(({ payload }) => payload.spec?.source === "estimate" || payload.estimatedPortion);
  const range = isToday ? "今日" : "当天";
  const nutritionLabel = t(`${range}营养`);
  const balance = isToday ? day.accumulatedBalance : historyBalance(day);
  const balanceLabel = isToday ? copyEnergy.liveBalance : day.shortfall === null ? copyEnergy.estimate : copyEnergy.completeEstimate;
  return <section className="card budget-card" aria-label={nutritionLabel} data-over={overBudget}>
    <CardHead title={nutritionLabel}>{estimated && <span className="fine">{t("含估算")}</span>}</CardHead>
    <dl className="energy-summary">
      <div className="energy-primary energy-budget">
        <dt>{overBudget ? copy.overBudget : copy.budgetLeft}</dt>
        {left === null ? <dd className="fine">—</dd> : <dd><strong>{whole.format(Math.abs(left))}</strong><small>kcal</small></dd>}
      </div>
      <div className="energy-primary energy-balance">
        <dt>{balanceLabel}{balance !== null && <> · {t(balanceKind(balance))}</>}</dt>
        {balance === null ? <dd className="fine">{copyEnergy.noComparison}</dd> :
          <dd><strong>{whole.format(Math.abs(balance))}</strong><small>kcal</small></dd>}
      </div>
    </dl>
    <EnergyMeasures day={day} isToday={isToday}/>
    {consumed && target && <progress className="energy-progress" max={target.kcal || 1} value={Math.min(target.kcal || 1, consumed.kcal)}
      aria-label={t(`${range}热量进度`)}/>}
    <div className="energy-notes">
      <DailyBalanceStatus day={day} onFoodComplete={onFoodComplete}/>
      {!isToday && target && <p className="fine">{day.targetSaved ? copy.savedTarget : copy.currentTarget}</p>}
    </div>
    <div className="macros">{MACROS.map((macro) => {
      const goal = target?.[macro] ?? (macro === "carbs" ? null : profile[macro]);
      const delta = consumed && goal !== null ? goal - consumed[macro] : null;
      return <div className={`macro ${macro}`} key={macro}>
        <div className="macro-title"><span/>{t(NUTRIENT_LABEL[macro])}</div>
        <p><strong>{consumed ? number.format(consumed[macro]) : "—"}</strong><span>{goal === null ? " g" : ` / ${number.format(goal)} g`}</span></p>
        {consumed && goal !== null && <progress max={goal || 1} value={Math.min(goal || 1, consumed[macro])}
          aria-label={isToday ? t`今日${t(NUTRIENT_LABEL[macro])}进度` : t`当天${t(NUTRIENT_LABEL[macro])}进度`}/>}
        {delta !== null && <small>{delta < -0.05 ? t("超出") : t("剩余")} {number.format(Math.abs(delta))} g</small>}
      </div>;
    })}</div>
    {isToday && <IntakeSuggestion day={day}/>}
    <BalanceAverages rows={records} profile={profile} day={day.day} today={today}/>
  </section>;
}

export function Dashboard({ today, profile, dayStats, records, foods, workouts, weights, onFood,
  onWeight, onFoodComplete, onFoodEdit, onFoodDelete, onWorkoutEdit, onWorkoutDelete }: {
  today: string; profile: Profile; dayStats: CalendarDayStats; records: Row[];
  foods: LogRow<"food">[]; workouts: LogRow<"workout">[]; weights: LogRow<"weight">[];
  onFood: () => void; onWeight: () => void; onFoodComplete: (complete: boolean) => void;
  onFoodEdit: (row: LogRow<"food">) => void; onFoodDelete: (row: LogRow<"food">) => void;
  onWorkoutEdit: (row: LogRow<"workout">) => void; onWorkoutDelete: (row: LogRow<"workout">) => void;
}) {
  const { language, t } = useLanguage();
  // Anchor every card, including the weight trend, to the displayed day.
  const { day } = dayStats;
  const isToday = day === today;
  const stats = trend(weights.map(({ payload }) => payload), day, profile);
  const dailyFoods = foods.filter(({ payload }) => payload.day === day);
  const dailyWorkouts = workouts.filter(({ payload }) => payload.day === day).sort((a, b) => b.payload.time - a.payload.time);
  const showWeight = isToday || Boolean(stats.latest);
  const copy = nutritionCopy[language];
  const { energy } = dayStats;
  const en = language === "en";

  return <div className="dashboard-grid">
    <div className="dashboard-column">
      <Budget day={dayStats} rows={dailyFoods} records={records} profile={profile} today={today} onFoodComplete={onFoodComplete}/>
      <section className="card meals-card">
        <CardHead title={t(isToday ? "今日饮食" : "当天饮食")} icon="food"><a className="text-link" href="#food">{t("饮食历史")}</a></CardHead>
        {dailyFoods.length ? <FoodList rows={dailyFoods} onEdit={onFoodEdit} onDelete={onFoodDelete}/> :
          <Empty icon="bowl" title={t(isToday ? "今天还没有饮食记录。" : "当天没有饮食记录。")}
            action={<Button onClick={onFood} icon="plus">{t("添加食物")}</Button>}/>}
      </section>
    </div>
    <div className="dashboard-column">
      <section className="card today-workouts">
        <CardHead title={isToday ? (en ? "Training & energy today" : "今日训练与消耗") : (en ? "Training & energy" : "当天训练与消耗")}
          icon="lift"><a className="text-link" href="#training">{t("训练记录")}</a></CardHead>
        <dl className="energy-measures workout-energy-totals">
          <div><dt>{energy?.source === "calibrated" ? copy.calibration : copy.formula}</dt>
            <dd>{energy?.baseline == null ? "—" : <>{whole.format(energy.baseline)} <small>kcal</small></>}</dd></div>
          <div><dt>{copy.addedEnergy}</dt><dd>{energy && (!energy.unestimatedWorkouts || energy.workoutDetails.some(({ extraKcal }) => extraKcal !== null)) ?
            <>{whole.format(energy.training)} <small>kcal</small></> : "—"}</dd></div>
        </dl>
        {dailyWorkouts.length ? <WorkoutList rows={dailyWorkouts} energyWeight={dayStats.weight} onEdit={onWorkoutEdit} onDelete={onWorkoutDelete}/> :
          <p className="muted inner-text">{copy.trainingEmpty}</p>}
        <TrainingEstimateNotes day={dayStats} isToday={isToday}/>
      </section>
      <section className="card weight-card">
        <CardHead title={t("体重趋势")} icon="scale"><button type="button" className="text-link" onClick={onWeight}>{t("记录体重")}</button></CardHead>
        <div className="weight-highlight">
          <div><strong>{showWeight ? number.format(stats.current) : "—"}</strong>{showWeight && <> <span>kg</span></>}</div>
          <span className="weight-caption">{stats.latest ? t`${compactDay(stats.latest.day)} 实测` :
            t(isToday ? "设置体重" : "截至当天暂无体重记录")}</span>
        </div>
        <WeightPlot rows={stats.sorted} today={day} days={30}/>
        <div className="weight-card-footer">
          <span>{stats.recent ? t`7 日均重 ${number.format(stats.recent.kg)} kg` : t`目标 ${number.format(profile.goalWeight)} kg`}</span>
          <a className="text-link" href="#progress">{t("查看进度")}</a>
        </div>
      </section>
    </div>
  </div>;
}
