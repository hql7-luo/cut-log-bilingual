"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { shiftDay } from "./dates";
import { DEMO_EDITION } from "./public-config";
import { EMPTY_SLEEP, sampleSleep, type Night, type SleepData, type SleepSyncSummary } from "./sleep";
import type { StepDay, StepIndex } from "./steps";
import { pullSteps, pullNightHistory, pullSleep, pullSleepStatus } from "./supabase";
import type { useCloudAuth } from "./use-tracker";

type ReadStatus = "loading" | "error" | "ready";
type SleepRead<T> = { key: string; data: T | null; status: Exclude<ReadStatus, "loading"> };

export type SleepView = SleepData & {
  status: "demo" | "signed-out" | ReadStatus;
  sync?: { status: ReadStatus; summary: SleepSyncSummary | null };
};

// Keep each read scoped to its own account and date key, including cached results after a failed refresh.
function useAccountRead<T>(key: string | undefined, enabled: boolean, token: () => Promise<string>,
  read: (access: string, signal: AbortSignal) => Promise<T>, refreshEvent = 0, intervalMs = 60_000) {
  const [result, setResult] = useState<SleepRead<T> | null>(null);

  useEffect(() => {
    if (!key || !enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    async function refresh() {
      if (running || signal.aborted || document.visibilityState === "hidden" || !key) return;
      running = true;
      try {
        const access = await token();
        if (signal.aborted) return;
        const data = await read(access, signal);
        if (!signal.aborted) setResult({ key, data, status: "ready" });
      } catch {
        if (!signal.aborted) setResult((before) => ({ key, data: before?.key === key ? before.data : null, status: "error" }));
      } finally { running = false; }
    }
    void refresh();
    const interval = window.setInterval(refresh, intervalMs);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      controller.abort();
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [enabled, key, read, token, refreshEvent, intervalMs]);

  return result?.key === key ? result : null;
}

export function useSleep(auth: ReturnType<typeof useCloudAuth>, today: string, day: string, enabled: boolean, days = 30): SleepView {
  const user = auth.session?.user.id;
  const examples = useMemo(() => DEMO_EDITION ? sampleSleep(today) : EMPTY_SLEEP, [today]);
  const readWindow = useCallback((access: string, signal: AbortSignal) =>
    pullSleep(access, shiftDay(day, 1 - days), day, signal), [day, days]);
  const windowRead = useAccountRead(user ? user + ":" + day + ":" + days : undefined, enabled && !DEMO_EDITION, auth.token, readWindow);
  const syncRead = useAccountRead(user, enabled && !DEMO_EDITION, auth.token, pullSleepStatus);
  if (DEMO_EDITION) return { ...examples, status: "demo" };
  if (!user) return { ...EMPTY_SLEEP, status: auth.ready ? "signed-out" : "loading" };
  return {
    ...(windowRead?.data ?? EMPTY_SLEEP),
    status: windowRead?.status ?? "loading",
    sync: { status: syncRead?.status ?? "loading", summary: syncRead?.data ?? null },
  };
}


// Secondary pages load only the nights needed for their active view.
export function useHealthNights(auth: ReturnType<typeof useCloudAuth>, today: string, from: string | null, to: string, enabled: boolean, examples = true): { nights: Night[]; status: "ready" | "signedOut" | "loading" | "error" } {
  const owner = auth.session?.user.id;
  const sample = useMemo(() => DEMO_EDITION ? sampleSleep(today).nights : [], [today]);
  const read = useCallback((token: string, signal: AbortSignal) => pullNightHistory(token, from, to, signal), [from, to]);
  const result = useAccountRead(owner ? [owner, from ?? "all", to].join(":") : undefined, enabled && !DEMO_EDITION, auth.token, read);
  return {
    nights: DEMO_EDITION ? (examples ? sample.filter(({ day }) => (!from || day >= from) && day <= to) : []) : result?.data ?? [],
    status: DEMO_EDITION ? "ready" : !owner ? auth.ready ? "signedOut" : "loading" : result?.status ?? "loading",
  };
}

export type StepHistoryView = { rows: StepDay[]; byDay: StepIndex; status: ReadStatus | "signedOut"; refresh: () => void };
const NO_STEPS: StepDay[] = [];

// Read once for the account; all pages use the same snapshot, and opening them never calls Muse.
export function useStepHistory(auth: ReturnType<typeof useCloudAuth>, today: string, demoSteps: StepDay[] | undefined): StepHistoryView {
  const owner = auth.session?.user.id;
  const [refreshEvent, setRefreshEvent] = useState(0);
  const refresh = useCallback(() => setRefreshEvent((value) => value + 1), []);
  const read = useCallback((token: string, signal: AbortSignal) => pullSteps(token, null, today, signal), [today]);
  const result = useAccountRead(owner ? `${owner}:steps` : undefined, !DEMO_EDITION, auth.token, read, refreshEvent, 60_000);
  const rows = DEMO_EDITION ? demoSteps ?? NO_STEPS : result?.data ?? NO_STEPS;
  const byDay = useMemo(() => new Map(rows.map((row) => [row.day, row])), [rows]);
  return { rows, byDay, refresh,
    status: DEMO_EDITION ? "ready" : !owner ? auth.ready ? "signedOut" : "loading" : result?.status ?? "loading" };
}
