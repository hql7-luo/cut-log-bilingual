"use client";

import { useMemo, useState } from "react";
import { compactDay } from "../lib/dates";
import { MUSCLE_LABELS, type Profile, type Row } from "../lib/model";
import { dualWeight, workingSets } from "../lib/strength";
import { recommendTraining } from "../lib/training-cycle";
import { trainingPlan, type SuggestedPlan } from "../lib/training-plan";
import type { StepIndex } from "../lib/steps";
import type { SleepView } from "../lib/use-sleep";
import { useLanguage } from "./language";
import { Button } from "./ui";

export function TrainingPlanPanel({ rows, profile, today, sleep, steps, hasDraft, open }: {
  rows: Row[]; profile: Profile; today: string; sleep: SleepView; steps: StepIndex;
  hasDraft: boolean; open: (plan?: SuggestedPlan) => void;
}) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [expanded, setExpanded] = useState(false);
  const plan = useMemo(() => {
    if (!expanded) return null;
    const advice = recommendTraining({ rows, profile, nights: sleep.nights, day: today, today, steps,
      demoSleep: sleep.status === "demo", sleepCurrent: sleep.status === "ready" || sleep.status === "demo" });
    return trainingPlan(rows, profile, today, advice);
  }, [expanded, rows, profile, sleep.nights, sleep.status, steps, today]);
  const suggestions = {
    maintain: en ? "Repeat the last working load." : "可维持上次工作组重量。",
    "increase-option": en ? "If reps stay controlled, consider the smallest available increase." : "动作稳定且仍有余力时，可试器械允许的最小加重。",
    "fewer-sets": en ? "Start with fewer working sets and keep the effort comfortable." : "先减少工作组，保留余力。",
    template: en ? "Starting point from your saved template." : "以已保存模板为起点。",
    unrecorded: en ? "Enter load and reps when you have them." : "按实际填写重量和次数。",
  };
  return <details className="card padded feature-disclosure" onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>{en ? "Suggested workout" : "建议训练计划"}</summary>
    {plan && <div className="analytics-group">
      <p><strong>{plan.muscles.map((muscle) => t(MUSCLE_LABELS[muscle])).join(" · ")}</strong>
        {plan.template && <small className="fine"> · {t(plan.template)}</small>}</p>
      {(plan.reduced || plan.advice === "completed") && <p className="fine">{plan.advice === "completed"
        ? (en ? "Strength training is logged today. Use this plan for your next session." : "今天已有力量训练记录。可将这份计划用于下次训练。")
        : (en ? "Consider recovery today. If you train, keep the session shorter and lighter." : "今天可优先恢复。若选择训练，建议缩短并降低强度。")}</p>}
      {plan.moves.length ? <ul className="feature-entry-list">{plan.moves.map(({ move, previous, previousDay, suggestion }, index) => <li key={index}>
        <strong>{t(move.name)}{move.variant && ` · ${t(move.variant)}`}</strong>
        {previous && <p className="fine">{en ? "Last" : "上次"} {compactDay(previousDay!)} · {workingSets(previous)
          .slice(0, 8).map((set) => `${dualWeight(set.weight, set.unit)} × ${set.reps}`).join(" / ")}</p>}
        {move.sets.length > 0 && <p className="fine">{en ? "Draft" : "草稿建议"} · {move.sets.length} {en ? "working sets" : "个工作组"}</p>}
        <p className="fine">{suggestions[suggestion]}</p>
      </li>)}</ul> : <p className="fine">{en ? "Save a template or log a few sets to personalize the exercise list." : "保存模板或记录几组训练后，可在这里看到个性化动作。"}</p>}
      <div><Button onClick={() => open(hasDraft ? undefined : plan)}>{hasDraft
        ? (en ? "Resume saved draft" : "继续已有草稿") : (en ? "Open editable draft" : "打开可编辑草稿")}</Button></div>
    </div>}
  </details>;
}
