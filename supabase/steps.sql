-- Install after sleep.sql. Rate counters are independent of the existing sleep job.
begin;

alter table cut_log_private.agent_keys
  add column if not exists steps_hour timestamptz,
  add column if not exists steps_requests integer not null default 0;

create table if not exists public.daybaseline_steps (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  steps integer not null check (steps between 0 and 200000),
  override_steps integer check (override_steps between 0 and 200000),
  is_final boolean not null,
  observed_at timestamptz not null,
  received_at timestamptz not null default now(),
  primary key (user_id, day)
);

alter table public.daybaseline_steps enable row level security;
revoke all on public.daybaseline_steps from public, anon, authenticated;
grant select, update (override_steps) on public.daybaseline_steps to authenticated;
drop policy if exists daybaseline_steps_owner on public.daybaseline_steps;
create policy daybaseline_steps_owner on public.daybaseline_steps for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists daybaseline_steps_correct on public.daybaseline_steps;
create policy daybaseline_steps_correct on public.daybaseline_steps for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create table if not exists cut_log_private.steps_receipts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  receipt uuid not null,
  created_at timestamptz not null,
  expected jsonb not null
);
alter table cut_log_private.steps_receipts enable row level security;
revoke all on cut_log_private.steps_receipts from public, anon, authenticated;

-- Bind the caller to one account through the existing Apple Health write credential.
create or replace function cut_log_private.steps_owner(p_token text)
returns uuid language sql stable set search_path = '' as $$
  select user_id from cut_log_private.agent_keys
  where p_token ~ '^sleep_[a-f0-9]{64}$'
    and token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    and can_sync_sleep and revoked_at is null and (expires_at is null or expires_at > now());
$$;
revoke all on function cut_log_private.steps_owner(text) from public, anon, authenticated;

-- Missing buckets are omitted. Each accepted observation replaces a cumulative value.
create or replace function public.daybaseline_sync_steps(p_token text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cut_log_private.steps_owner(p_token);
  bucket timestamptz := date_trunc('hour', now(), 'UTC');
  observation timestamptz;
  observed_day date;
  item jsonb;
  entry_day date;
  count_steps integer;
  final_day boolean;
  saved integer := 0;
  expected jsonb := '[]'::jsonb;
  seen date[] := array[]::date[];
  receipt_id uuid := gen_random_uuid();
  existing public.daybaseline_steps%rowtype;
begin
  if owner_id is null then return jsonb_build_object('status', 401, 'error', 'invalid_token'); end if;
  update cut_log_private.agent_keys k
    set steps_hour = bucket, steps_requests = case when k.steps_hour = bucket then k.steps_requests + 1 else 1 end
    where k.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
      and k.can_sync_sleep and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
      and (k.steps_hour is distinct from bucket or k.steps_requests < 12);
  if not found then return jsonb_build_object('status', 429, 'error', 'rate_limit_exceeded'); end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 8423));

  begin
    if jsonb_typeof(p_payload) is distinct from 'object'
      or pg_column_size(p_payload) > 10000
      or (p_payload - array['observed_at','steps']) <> '{}'::jsonb
      or not coalesce(p_payload->>'observed_at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$', false)
      or jsonb_typeof(p_payload->'steps') is distinct from 'array' then
      raise exception using errcode = '22023';
    end if;
    if jsonb_array_length(p_payload->'steps') not between 1 and 31 then raise exception using errcode = '22023'; end if;
    observation := (p_payload->>'observed_at')::timestamptz;
    if observation > now() + interval '5 minutes' or observation < now() - interval '31 days' then
      raise exception using errcode = '22023';
    end if;
    observed_day := (observation at time zone 'America/Los_Angeles')::date;

    for item in select value from jsonb_array_elements(p_payload->'steps') loop
      if jsonb_typeof(item) is distinct from 'object' or (item - array['day','steps','final']) <> '{}'::jsonb
        or not coalesce(item->>'day' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', false)
        or jsonb_typeof(item->'steps') is distinct from 'number' or not coalesce(item->>'steps' ~ '^[0-9]{1,6}$', false)
        or jsonb_typeof(item->'final') is distinct from 'boolean' then raise exception using errcode = '22023'; end if;
      entry_day := (item->>'day')::date;
      count_steps := (item->>'steps')::integer;
      final_day := (item->>'final')::boolean;
      if count_steps > 200000 or entry_day > least(observed_day, (now() at time zone 'America/Los_Angeles')::date)
        or entry_day < observed_day - 30 or final_day <> (entry_day < observed_day) or entry_day = any(seen)
      then raise exception using errcode = '22023'; end if;
      seen := array_append(seen, entry_day);

      select * into existing from public.daybaseline_steps where user_id = owner_id and day = entry_day;
      if found and (existing.is_final and not final_day or existing.observed_at >= observation) then
        if existing.steps <> count_steps or existing.is_final <> final_day then raise exception using errcode = 'P0001'; end if;
      elsif not found or existing.steps <> count_steps or existing.is_final <> final_day then
        insert into public.daybaseline_steps (user_id, day, steps, is_final, observed_at)
        values (owner_id, entry_day, count_steps, final_day, observation)
        on conflict (user_id, day) do update
          set steps = excluded.steps, is_final = excluded.is_final,
              observed_at = excluded.observed_at, received_at = now();
        saved := saved + 1;
      elsif observation > existing.observed_at then
        -- Track how recently the unchanged sample was read, rejecting older conflicting snapshots.
        update public.daybaseline_steps set observed_at = observation where user_id = owner_id and day = entry_day;
      end if;
      expected := expected || jsonb_build_array(item);
    end loop;

    insert into cut_log_private.steps_receipts (user_id, receipt, created_at, expected)
    values (owner_id, receipt_id, now(), expected) on conflict (user_id) do update
      set receipt = excluded.receipt, created_at = excluded.created_at, expected = excluded.expected;
    return jsonb_build_object('status', 200, 'receipt', receipt_id, 'saved', saved);
  exception
    when invalid_parameter_value or datetime_field_overflow or invalid_datetime_format then
      return jsonb_build_object('status', 422, 'error', 'invalid_steps_payload');
    when raise_exception then
      return jsonb_build_object('status', 409, 'error', 'stale_steps_conflict');
  end;
end
$$;

-- The second transaction confirms the intended raw totals without returning health values to the connector.
create or replace function public.daybaseline_verify_steps(p_token text, p_receipt uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := cut_log_private.steps_owner(p_token);
  wanted jsonb;
  confirmed integer;
begin
  if owner_id is null then return jsonb_build_object('status', 401, 'verified', false); end if;
  select expected into wanted from cut_log_private.steps_receipts where user_id = owner_id and receipt = p_receipt
    and created_at > now() - interval '15 minutes';
  if wanted is null then return jsonb_build_object('status', 409, 'verified', false); end if;
  select count(*) into confirmed
  from jsonb_array_elements(wanted) as m(item) join public.daybaseline_steps s
    on s.user_id = owner_id and s.day = (m.item->>'day')::date
    and s.steps = (m.item->>'steps')::integer and s.is_final = (m.item->>'final')::boolean;
  return jsonb_build_object('status', 200, 'verified', confirmed = jsonb_array_length(wanted), 'confirmed', confirmed);
end
$$;

revoke all on function public.daybaseline_sync_steps(text,jsonb), public.daybaseline_verify_steps(text,uuid) from public, anon, authenticated;
grant execute on function public.daybaseline_sync_steps(text,jsonb), public.daybaseline_verify_steps(text,uuid) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
