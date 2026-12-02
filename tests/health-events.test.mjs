import assert from "node:assert/strict";
import test from "node:test";
import { parseBackup } from "../src/lib/backup.ts";
import { recordsCsv } from "../src/lib/export.ts";
import { eventsInRange, validHealthEvent } from "../src/lib/health-events.ts";

const trip = { category: "travel", start: "2026-11-30", end: "2026-12-02", title: "Trip", note: "Time zone changed" };
const event = { kind: "health_event", id: "trip", payload: trip };

test("event ranges include both endpoints and reject invalid days and unnamed custom events", () => {
  assert.equal(validHealthEvent(trip, "2026-12-02"), true);
  assert.equal(validHealthEvent({ ...trip, end: "2026-12-03" }, "2026-12-02"), false);
  assert.equal(validHealthEvent({ ...trip, start: "2026-11-31" }, "2026-12-02"), false);
  assert.equal(validHealthEvent({ ...trip, category: "other", title: "" }, "2026-12-02"), false);
  for (const day of ["2026-11-30", "2026-12-01", "2026-12-02"]) assert.equal(eventsInRange([event], day, day).length, 1);
  assert.equal(eventsInRange([event], "2026-12-03", "2026-12-04").length, 0);
  assert.equal(eventsInRange([{ ...event, sample: true }], "2026-12-02", "2026-12-02", true).length, 0);
});

test("event range and note survive backup and CSV", () => {
  const data = { records: [event], nights: [], reports: [], steps: [] };
  const result = parseBackup({ format: "daybaseline-backup", version: 3, createdAt: "2026-12-02T18:00:00Z",
    scope: "account", data }, "account");
  assert.deepEqual(result.data.records[0], event);
  assert.match(recordsCsv([event], "en"), /"health_event","2026-11-30"/);
});
