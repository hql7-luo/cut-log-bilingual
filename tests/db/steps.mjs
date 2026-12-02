import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { shiftDay, todayLA } from "../../src/lib/dates.ts";

const { PGlite } = await import(process.env.DAYBASELINE_PGLITE ?? "@electric-sql/pglite");
const db = new PGlite();
const owner = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const token = "sleep_" + "a".repeat(64);
const second = "sleep_" + "b".repeat(64);
const invalid = "sleep_" + "c".repeat(64);
const hash = (value) => createHash("sha256").update(value).digest("hex");
const day = todayLA();
const yesterday = shiftDay(day, -1);
const observation = (offset = 0) => new Date(Date.now() + offset * 1_000).toISOString();
const oldObservation = new Date(Date.now() - 86_400_000).toISOString();
const entry = (date, count, final) => ({ day: date, steps: count, final });
const rpc = async (name, args) => (await db.query(`select public.${name}($1,$2) response`, args)).rows[0].response;
const push = (steps, stamp = observation(), key = token) => rpc("daybaseline_sync_steps", [key, JSON.stringify({ steps, observed_at: stamp })]);
const verify = (receipt, key = token) => rpc("daybaseline_verify_steps", [key, receipt]);
const stored = async (date) => (await db.query("select * from public.daybaseline_steps where day = $1 and user_id = $2", [date, owner])).rows[0];

try {
  await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;`);
  await db.query("insert into auth.users values ($1),($2)", [owner, other]);
  for (const file of ["schema", "agent", "sleep", "steps"]) {
    await db.exec(await readFile(new URL(`../../supabase/${file}.sql`, import.meta.url), "utf8"));
  }
  await db.query(`insert into cut_log_private.agent_keys (token_hash,user_id,label,can_sync_sleep)
    values ($1,$2,'owner test',true),($3,$4,'other test',true)`, [hash(token), owner, hash(second), other]);
  await db.exec("set role anon");
  assert.equal((await push([entry(day, 1, false)], observation(), invalid)).status, 401);
  const midnight = await push([entry(yesterday, 200, false)], oldObservation);
  assert.equal(midnight.status, 200);
  const stamp = observation();
  const initial = [entry(yesterday, 2650, true), entry(day, 0, false)];
  const first = await push(initial, stamp);
  assert.deepEqual(await verify(first.receipt), { status: 200, confirmed: 2, verified: true });
  assert.equal((await verify(first.receipt, second)).status, 409);
  await assert.rejects(db.query("select * from public.daybaseline_steps"), { code: "42501" });
  const identical = await push(initial, stamp);
  assert.equal(identical.saved, 0);
  assert.equal((await verify(identical.receipt)).verified, true);
  assert.equal((await push([entry(day, 810, false)], observation(1))).saved, 1);
  assert.equal((await push([entry(day, 4, false)], stamp)).status, 409);
  assert.equal((await push([entry(yesterday, 260, false)], oldObservation)).status, 409);
  assert.equal((await push([entry(shiftDay(day, -2), 5, true), entry(day, 5, true)])).status, 422);
  await db.exec("reset role");
  assert.equal(await stored(shiftDay(day, -2)), undefined);
  assert.equal((await stored(day)).steps, 810);
  assert.equal((await stored(yesterday)).steps, 2650);

  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [other]);
  await db.exec("set role authenticated");
  assert.equal((await db.query("select * from public.daybaseline_steps")).rows.length, 0);
  assert.equal((await db.query("update public.daybaseline_steps set override_steps = 10")).affectedRows, 0);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  assert.equal((await db.query("update public.daybaseline_steps set override_steps = 0 where day = $1", [yesterday])).affectedRows, 1);
  await assert.rejects(db.query("update public.daybaseline_steps set steps = 25"), { code: "42501" });
  await db.exec("reset role");
  const change = await push([entry(yesterday, 2420, true)], observation(2));
  assert.equal((await verify(change.receipt)).verified, true);
  assert.equal((await stored(yesterday)).steps, 2420);
  assert.equal((await stored(yesterday)).override_steps, 0);
  assert.equal((await db.query("select sleep_requests from cut_log_private.agent_keys where user_id=$1", [owner])).rows[0].sleep_requests, 0);
  console.log("Steps SQL: owner isolation, committed readback, zero, retry, stale and invalid batches, independent quota and manual override passed.");
} finally {
  await db.close();
}
