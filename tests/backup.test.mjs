import assert from "node:assert/strict";
import test from "node:test";
import { backupDates, createBackup, demoBackupData, parseBackup, planLocalRestore } from "../src/lib/backup.ts";
import { sampleRows } from "../src/lib/sample.ts";
import { DEFAULT_PROFILE } from "../src/lib/model.ts";

const day = "2026-11-25";
const record = (kind, id, payload) => ({ kind, id, payload, cursor: 0, revision: 1 });
const weight = record("weight", day, { day, kg: 79 });
const empty = { records: [], nights: [], reports: [], steps: [] };
const scope = "account";

test("archive preserves nested associations, provenance, and date coverage while stripping credentials", () => {
  const profile = record("profile", "personal", { ...DEFAULT_PROFILE, api_key: "hidden",
    bodyMeasurements: [{ id: "body", day, source: "tape", waist: 80 }],
    energyCalibrations: [{ fromDay: day, days: 14, tdee: 2300, baseline: 2100 }],
    strengthHistoryLinks: [{ setup: "bench", ids: ["bench-1", "bench-2"] }],
    trainingCycle: { order: ["chest", "back", "shoulders", "legs", "extra"] } });
  const secret = "records_" + "s".repeat(43);
  const night = { night: { day, user_id: "hidden", start_at: day + "T06:00:00Z", end_at: day + "T14:00:00Z",
    observed_at: day + "T17:00:00Z", asleep_minutes: 420 }, correction: { updated_at: day + "T17:00:00Z", edits: { asleep_minutes: 425 } } };
  const backup = createBackup(scope, { records: [profile, weight], nights: [night],
    reports: [{ kind: "daily", day, observed_at: night.night.observed_at, summary: "Review " + secret, advice: "Read later" }] });
  const encoded = JSON.stringify(backup);
  assert.doesNotMatch(encoded, /hidden|user_id|api_key/);
  assert.equal(encoded.includes(secret), false);
  assert.deepEqual(backupDates(backup.data), { from: day, to: day });
  assert.equal(backup.data.records[0].payload.bodyMeasurements[0].waist, 80);
  assert.equal(backup.data.records[0].payload.strengthHistoryLinks[0].ids.length, 2);
  assert.deepEqual(backup.data.nights[0].correction.edits, { asleep_minutes: 425 });
  assert.equal(parseBackup(JSON.parse(encoded), scope).version, 3);
  assert.throws(() => parseBackup(backup, "demo"));
});

test("version 1 is migrated and malformed or repeated rows are rejected", () => {
  const header = { format: "daybaseline-backup", version: 1, scope, createdAt: day + "T12:00:00Z" };
  assert.equal(parseBackup({ ...header, records: [weight] }, scope).data.records[0].payload.kg, 79);
  assert.throws(() => parseBackup({ ...header, records: [weight, weight] }, scope));
  assert.throws(() => parseBackup({ ...header, records: [{ ...weight, payload: { day, kg: "99" } }] }, scope));
  assert.throws(() => parseBackup({ ...header, version: 4, records: [] }, scope));
});

test("restore skips duplicates, conflicts and tombstones, including stale previews", () => {
  const incoming = { ...empty, records: [weight] };
  const key = "weight:" + day;
  assert.equal(planLocalRestore(incoming, {}).add, 1);
  assert.equal(planLocalRestore(incoming, { [key]: weight }).duplicate, 1);
  assert.equal(planLocalRestore(incoming, { [key]: { ...weight, payload: null } }).conflict, 1);
  const defaultDemo = demoBackupData(sampleRows(day));
  assert.deepEqual(createBackup("demo", defaultDemo).data.records.length, defaultDemo.records.length);
});

test("v1/v2 are readable and v3 round-trips Apple Health metadata without confusing zero and missing", () => {
  const stamp = day + "T17:00:00Z";
  const step = { day, steps: 6600, override_steps: 0, is_final: false, observed_at: stamp, received_at: stamp };
  const backup = createBackup("account", { ...empty, steps: [step] }, new Date(stamp));
  assert.deepEqual(parseBackup(JSON.parse(JSON.stringify(backup)), "account").data.steps, [step]);
  assert.deepEqual(backupDates(backup.data), { from: day, to: day });
  const header = { ...backup, version: 2, data: { records: [weight], nights: [], reports: [] } };
  assert.deepEqual(parseBackup(header, "account").data.steps, []);
  assert.throws(() => createBackup("account", { ...empty, steps: [step, step] }));
  for (const invalid of [{ ...step, steps: -1 }, { ...step, override_steps: 1.5 }, { ...step, is_final: "false" }, { ...step, received_at: day }])
    assert.throws(() => createBackup("account", { ...empty, steps: [invalid] }));
  const demo = createBackup("demo", demoBackupData([], [step]));
  assert.deepEqual(planLocalRestore(demo.data, {}).addedSteps, [step]);
  assert.equal(planLocalRestore(demo.data, {}, [step]).duplicate, 1);
  assert.equal(planLocalRestore(demo.data, {}, [{ ...step, steps: 99 }]).conflict, 1);
});
