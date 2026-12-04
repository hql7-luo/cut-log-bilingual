"use client";

import { useMemo, useState } from "react";
import { MUSCLE_LABELS, type LogRow, type StrengthHistoryLink } from "../lib/model";
import { muscleVolume } from "../lib/muscle-volume";
import { useLanguage } from "./language";

export function MuscleVolume({ rows, today, links }: { rows: LogRow<"workout">[]; today: string; links?: StrengthHistoryLink[] }) {
  const { language, t } = useLanguage();
  const en = language === "en";
  const [days, setDays] = useState<7 | 30>(7);
  const volume = useMemo(() => muscleVolume(rows, today, days, links), [rows, today, days, links]);
  return <details className="energy-breakdown">
    <summary>{en ? "Working sets by muscle" : "肌群训练量"}</summary>
    <div className="segments compact" role="group" aria-label={en ? "Training volume period" : "训练量范围"}>
      {([7, 30] as const).map((value) => <button type="button" key={value} aria-pressed={days === value} onClick={() => setDays(value)}>
        {en ? `${value} days` : `${value} 天`}
      </button>)}
    </div>
    <p className="fine">{en ? "Sets count once, under the exercise's direct muscle. Sets at 0–3 RIR include only reported effort." :
      "工作组只计入动作直接训练的肌群。0–3 RIR 组数仅使用已记录的余力。"}</p>
    <dl className="training-volume-list">{volume.map((row) => <div key={row.muscle}>
      <dt>{t(MUSCLE_LABELS[row.muscle])}</dt>
      <dd>{en ? `${row.work} sets · ${row.frequency} days · ${row.main} main / ${row.accessory} accessory` :
        `${row.work} 组 · ${row.frequency} 天 · 主要 ${row.main} / 辅助 ${row.accessory}`}</dd>
      <dd className="fine">{en ? `RIR recorded on ${row.knownRir} sets · ${row.nearFailure} at 0–3 RIR` :
        `已知 RIR ${row.knownRir} 组 · 0–3 RIR ${row.nearFailure} 组`}</dd>
      <dd className="fine">{row.baseline === null || row.missing > 0 ? (en ? "Limited comparable set history" : "可比组数记录不足") :
        en ? `Usual ${row.baseline} sets across ${row.priorFrequency} days` : `平时 ${row.baseline} 组，分布在 ${row.priorFrequency} 天`}</dd>
      {(row.increased || row.stayedLower) && <dd className="fine">{row.increased ?
        (en ? "Volume rose compared with your own history." : "训练量较个人历史明显增加。") :
        (en ? "Direct training stayed lower than your usual month." : "近一个月直接训练量持续低于个人平时水平。")}</dd>}
      {row.declining.length > 0 && <dd className="fine">{en ? "Repeated performance decline" : "近期表现持续下降"} · {row.declining.map((name) => t(name)).join(" · ")}</dd>}
    </div>)}</dl>
  </details>;
}
