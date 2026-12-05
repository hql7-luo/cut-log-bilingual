"use client";

import { useState } from "react";
import { dateRangeLabel } from "../lib/dates";
import { BACKUP_KINDS, MAX_BACKUP_BYTES, backupDates, createBackup, demoBackupData, parseBackup, planLocalRestore,
  type Backup, type RestoreCounts } from "../lib/backup";
import { DEMO_EDITION } from "../lib/public-config";
import { exportAccountBackup, readSession, restoreAccountBackup } from "../lib/supabase";
import type { useCloudAuth, useTracker } from "../lib/use-tracker";
import { useLanguage } from "./language";
import { Button } from "./ui";

const REMINDER_AGE = 30 * 86_400_000;
type Preview = { backup: Backup; version: number; counts: RestoreCounts };
type TextPair = readonly [string, string];
const kindLabels: Record<typeof BACKUP_KINDS[number], TextPair> = {
  profile: ["设置与关联", "Settings and links"], food: ["饮食", "Food"], food_day: ["饮食完整性", "Food day notes"],
  workout: ["训练及逐组记录", "Workouts and sets"], weight: ["体重", "Weights"], activity: ["旧活动记录", "Legacy activities"],
  sleep_segments: ["睡眠分段", "Sleep segments"],
  flexible_meal: ["放纵餐", "Flexible Meal"],
  health_event: ["健康事件", "Health events"],
  meal_combo: ["常用餐食", "Meal combinations"],
  food_preset: ["常吃食物", "Saved foods"], workout_preset: ["训练模板", "Workout templates"], strength_exercise: ["常用动作", "Saved exercises"],
};

function saveDownload(backup: Backup) {
  const file = new Blob([JSON.stringify(backup)], { type: "application/json" });
  if (file.size > MAX_BACKUP_BYTES) throw new Error("file too large");
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `daybaseline-${backup.scope}-${backup.createdAt.slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function backupTime(key: string) {
  try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; }
}

export function BackupPanel({ auth, store, refreshSleep }: { auth: ReturnType<typeof useCloudAuth>;
  store: ReturnType<typeof useTracker>; refreshSleep?: () => void }) {
  const { language } = useLanguage();
  const label = (zh: string, en: string) => language === "en" ? en : zh;
  const name = label("完整备份与恢复", "Full backup and restore");
  const account = auth.session?.user.id;
  const key = `daybaseline:backup-export:${DEMO_EDITION ? "demo" : account ?? "guest"}`;
  const [last, setLast] = useState(() => backupTime(key));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const enabled = store.ready && (DEMO_EDITION || (Boolean(account) && !auth.recovery && store.snapshot.pulled
    && !store.snapshot.pending.length && !Object.keys(store.snapshot.conflicts).length));
  const scope = DEMO_EDITION ? "demo" : "account";
  const shouldRemind = !DEMO_EDITION && enabled && store.rows.some((row) => row.payload !== null) && (!last || Date.now() - last >= REMINDER_AGE);

  function checkAccount() {
    if (!account || readSession()?.user.id !== account) throw new Error("account changed");
  }

  async function access() {
    checkAccount();
    const token = await auth.token();
    checkAccount();
    return token;
  }

  async function run(action: () => Promise<void>, failure: TextPair) {
    if (busy || !enabled) return;
    setBusy(true);
    setNotice("");
    try { await action(); } catch { setNotice(label(...failure)); }
    finally { setBusy(false); }
  }

  async function download() {
    const data = DEMO_EDITION ? demoBackupData(store.rows, store.demoSteps) : await exportAccountBackup(await access());
    if (!DEMO_EDITION) checkAccount();
    const backup = createBackup(scope, data);
    saveDownload(backup);
    const time = Date.parse(backup.createdAt);
    setLast(time);
    try { localStorage.setItem(key, String(time)); } catch { /* Export still works when local storage is disabled. */ }
    setNotice(label("已发起 JSON 下载。", "JSON download started."));
  }

  async function inspect(file: File) {
    setPreview(null);
    if (file.size > MAX_BACKUP_BYTES) {
      setNotice(label("备份文件超过 8 MB。", "The backup exceeds 8 MB."));
      return;
    }
    const raw = JSON.parse(await file.text());
    const backup = parseBackup(raw, scope);
    const counts = DEMO_EDITION ? planLocalRestore(backup.data, store.snapshot.rows, store.demoSteps) : await restoreAccountBackup(await access(), backup.data);
    if (!DEMO_EDITION) checkAccount();
    setPreview({ backup, version: raw.version, counts });
  }

  async function restore() {
    if (!preview) return;
    if (DEMO_EDITION) {
      const restored = await store.restoreDemo(preview.backup.data, preview.counts.ticket);
      if (!restored.applied) {
        setPreview({ ...preview, counts: restored });
        setNotice(label("记录有变化，请重新确认预览。", "Records changed. Review the updated preview."));
        return;
      }
    } else {
      const result = await restoreAccountBackup(await access(), preview.backup.data, preview.counts.ticket);
      checkAccount();
      if (!result.applied) {
        setPreview({ ...preview, counts: result });
        setNotice(label("记录有变化，请重新确认预览。", "Records changed. Review the updated preview."));
        return;
      }
      void store.sync();
      refreshSleep?.();
    }
    setPreview(null);
    setNotice(label(`已恢复 ${preview.counts.add} 条记录。`, `Restored ${preview.counts.add} records.`));
  }

  const dateRange = preview ? backupDates(preview.backup.data) : null;
  const profile = preview?.backup.data.records.find(({ kind }) => kind === "profile")?.payload;
  const profileLists = profile ? profile as Record<string, unknown> : {};
  return <details className="analytics-food-sources">
    <summary>{name}</summary>
    <div className="form-stack">
      <p className="fine">{DEMO_EDITION
        ? label("演示备份仅包含此浏览器内的可编辑示例记录。", "Demo backups contain editable records from this browser.")
        : label("JSON 包含健康记录、历史报告、目标和设置。请保存到你信任的位置。", "The JSON includes health records, report history, goals and settings. Store it somewhere you trust.")}</p>
      {last > 0 && <p className="fine">{label("上次导出", "Last export")} · {new Date(last).toLocaleString(language === "en" ? "en-US" : "zh-CN")}</p>}
      {shouldRemind && <p className="fine">{label("可以保存一份最新备份。", "Consider keeping a recent backup.")}</p>}
      {!enabled && !DEMO_EDITION && <p className="fine">{label("请登录并完成云端同步后再进行备份或恢复。", "Sign in and finish syncing to use backup or restore.")}</p>}
      <div className="inline-actions wrap">
        <Button variant="quiet" icon="download" disabled={busy || !enabled} onClick={() =>
          void run(download, ["备份下载失败，请检查同步状态后重试。", "Export failed. Check sync and try again."])}>{label("下载 JSON 备份", "Download JSON backup")}</Button>
        <label className="field">
          <span>{label("选择 JSON 备份", "Choose JSON backup")}</span>
          <input type="file" accept=".json,application/json" disabled={busy || !enabled} onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void run(() => inspect(file), ["无法读取这份备份。请检查版本、文件内容及账号模式。", "Could not preview this backup. Check its version, contents and edition."]);
          }}/>
        </label>
      </div>
      {preview && <div className="analytics-group">
        <p><strong>{label("恢复预览", "Restore preview")}</strong></p>
        <p className="fine">{new Date(preview.backup.createdAt).toLocaleString(language === "en" ? "en-US" : "zh-CN")} · v{preview.version}
          {dateRange ? ` · ${dateRangeLabel(dateRange.from, dateRange.to, language)}` : ""}</p>
        <ul className="fine list-disc pl-4">
          {BACKUP_KINDS.flatMap((kind) => {
            const count = preview.backup.data.records.filter((record) => record.kind === kind).length;
            return count ? [<li key={kind}>{label(...kindLabels[kind])} · {count}</li>] : [];
          })}
          {([
            ["bodyMeasurements", "身体指标", "Body measurements"],
            ["energyCalibrations", "TDEE 校准", "TDEE calibrations"],
            ["strengthHistoryLinks", "训练历史关联", "Strength history links"],
          ] as const).flatMap(([key, zh, en]) => {
            const entries = profileLists[key];
            return Array.isArray(entries) && entries.length ? [<li key={key}>{label(zh, en)} · {entries.length}</li>] : [];
          })}
          {preview.backup.data.nights.length > 0 && <li>{label("睡眠", "Sleep nights")} · {preview.backup.data.nights.length}</li>}
          {preview.backup.data.steps.length > 0 && <li>{label("步数", "Step totals")} · {preview.backup.data.steps.length}</li>}
          {preview.backup.data.reports.length > 0 && <li>{label("健康报告", "Health reports")} · {preview.backup.data.reports.length}</li>}
        </ul>
        <p>{label("新增", "New")} {preview.counts.add} · {label("重复", "Duplicates")} {preview.counts.duplicate} · {label("冲突", "Conflicts")} {preview.counts.conflict}</p>
        <p className="fine">{label("只合并新增记录，现有记录优先。", "This merge adds new records and keeps existing ones.")}</p>
        <div className="inline-actions wrap">
          <Button disabled={busy || !enabled || !preview.counts.add} onClick={() =>
            void run(restore, ["无法确认恢复结果，请重新预览。", "Restore result could not be confirmed. Preview the file again."])}>{label("确认安全合并", "Confirm safe merge")}</Button>
          <Button variant="quiet" disabled={busy} onClick={() => { setPreview(null); setNotice(""); }}>{label("取消", "Cancel")}</Button>
        </div>
      </div>}
      {notice && <p className="fine" role="status">{notice}</p>}
    </div>
  </details>;
}
