-- Install after schema.sql and agent-weekly.sql. Reuse existing scopes and quota.
begin;

-- A bounded energy projection for keys without the optional health-context scope.
create or replace function cut_log_private.flexible_energy_snapshot(p_owner uuid, p_today date)
returns jsonb language sql stable set search_path = '' as $$
  with selected as (
    (select f.* from public.fitness_rows f where f.user_id = p_owner and f.payload is not null
      and ((f.kind = 'profile' and f.id = 'personal') or
        (f.kind in ('workout','weight') and f.payload->>'day' between (p_today - 30)::text and p_today::text)
        or (f.kind in ('food','food_day') and f.payload->>'day' between (p_today - 58)::text and p_today::text))
      order by f.change_id limit 4001)
    union all
    (select f.* from public.fitness_rows f where f.user_id = p_owner and f.kind = 'weight' and f.payload is not null
      and f.payload->>'day' < (p_today - 30)::text
      and cut_log_private.agent_record_number(f.payload->'kg', 1, 1000, false)
      order by f.payload->>'day' desc, f.change_id desc limit 1)
  )
  select jsonb_build_object('status', case when count(*) > 4000 then 422 else 200 end, 'date', p_today,
    'rows', coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'id', r.id, 'revision', r.revision, 'cursor', r.change_id,
      'payload', case r.kind
        when 'profile' then cut_log_private.energy_fields(r.payload, array['age','sex','height','weight','goalWeight','goalDay',
          'protein','fat','deficitLower','deficitUpper','energyCalibrations','flexibleMealsPerWeek','smartFoodCompletion'])
        when 'food' then cut_log_private.energy_fields(r.payload, array['day','meal','amount','unit','grams'])
          || jsonb_build_object('spec', cut_log_private.energy_fields(nullif(r.payload->'spec', 'null'::jsonb),
            array['basisGrams','defaultUnit','defaultAmount','base','portions']))
        when 'workout' then cut_log_private.energy_fields(r.payload, array['day','kind','minutes','time','intensity',
          'speedKph','gradePercent','distanceKm','activeCaloriesOverride','strengthRole','muscles'])
          || jsonb_build_object('exercises', '[]'::jsonb)
        when 'weight' then cut_log_private.energy_fields(r.payload, array['day','kg'])
        when 'food_day' then cut_log_private.energy_fields(r.payload, array['day','complete','target'])
      end) order by r.change_id), '[]'::jsonb))
    from selected r
$$;
revoke all on function cut_log_private.flexible_energy_snapshot(uuid,date) from public, anon, authenticated;

create or replace function public.fitness_agent_flexible_meals(
  p_token text, p_action text, p_document jsonb, p_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  digest text;
  owner_id uuid;
  scopes text[];
  today date := (now() at time zone 'America/Los_Angeles')::date;
  bucket timestamptz := date_trunc('hour', now(), 'UTC');
  meal_day date := cut_log_private.agent_record_date(p_document->>'date');
  meal_slot text := p_document->>'meal';
  tag_id text := to_char(meal_day, 'YYYY-MM-DD') || '-' || meal_slot;
  tag_row public.fitness_rows%rowtype;
  marked boolean;
  anchors jsonb;
  next_payload jsonb;
  request_key text;
  signature text;
  previous cut_log_private.agent_requests%rowtype;
  result jsonb;
  tag_rows jsonb;
  snapshot jsonb;
begin
  if p_token is null or p_token !~ '^(cut_|records_)[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('status', 401, 'error', 'invalid_token');
  end if;
  digest := encode(sha256(convert_to(p_token,'UTF8')), 'hex');
  select k.user_id, k.record_scopes into owner_id, scopes from cut_log_private.agent_keys k
    where k.token_hash = digest and k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) for update;
  if not found then return jsonb_build_object('status', 401, 'error', 'invalid_token'); end if;
  if not (case p_action when 'query' then coalesce('food:query' = any(scopes), false)
    when 'patch' then coalesce('food:patch' = any(scopes), false) else false end)
  then return jsonb_build_object('status', 403, 'error', 'food_scope_required'); end if;
  if jsonb_typeof(p_document) is distinct from 'object' or pg_column_size(p_document) > 4000
    or ((p_action = 'patch' or p_document ? 'date' or p_document ? 'meal') and
      (meal_day is null or meal_day > today or coalesce(meal_slot, '') not in ('breakfast','lunch','dinner','snack')))
  then return jsonb_build_object('status', 400, 'error', 'invalid_meal_slot'); end if;
  update cut_log_private.agent_keys k
    set record_hour = bucket, record_requests = case when k.record_hour = bucket then k.record_requests + 1 else 1 end
    where k.token_hash = digest and (k.record_hour is distinct from bucket or k.record_requests < 120);
  if not found then return jsonb_build_object('status', 429, 'error', 'rate_limit_exceeded'); end if;

  if p_action = 'query' then
    if (p_document - array['date','meal']) <> '{}'::jsonb then return jsonb_build_object('status', 400, 'error', 'invalid_request'); end if;
    select coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'id', r.id, 'revision', r.revision,
       'cursor', r.change_id, 'payload', case when r.kind = 'flexible_meal' then r.payload
      else cut_log_private.energy_fields(r.payload, array['day','meal','name','amount','unit','grams','estimatedPortion','photoRange'])
        || jsonb_build_object('spec', cut_log_private.energy_fields(nullif(r.payload->'spec', 'null'::jsonb),
          array['basisGrams','defaultUnit','defaultAmount','base','source','portions','bounds'])) end)), '[]'::jsonb) into tag_rows
    from (
      with tags as (
        select t.* from public.fitness_rows t where t.user_id = owner_id and t.kind = 'flexible_meal'
          and t.payload is not null and t.payload->'marked' is distinct from 'false'::jsonb and t.payload->>'day' <= today::text and (tag_id is null or t.id = tag_id)
          and exists (select 1 from public.fitness_rows f where f.user_id = owner_id and f.kind = 'food'
            and f.payload is not null and t.payload->'foodIds' ? f.id
            and f.payload->>'day' = t.payload->>'day' and f.payload->>'meal' = t.payload->>'meal')
        order by t.id desc limit 120
      )
      select * from tags
      union all
      select f.* from public.fitness_rows f where f.user_id = owner_id and f.kind = 'food' and f.payload is not null
        and exists (select 1 from tags t where f.payload->>'day' = t.payload->>'day' and f.payload->>'meal' = t.payload->>'meal')
    ) r;
    if tag_id is not null then
      select * into tag_row from public.fitness_rows where user_id = owner_id and kind = 'flexible_meal' and id = tag_id;
      return jsonb_build_object('status', 200, 'date', today, 'tag_rows', tag_rows,
        'slot', jsonb_build_object('date', meal_day, 'meal', meal_slot, 'revision', coalesce(tag_row.revision, 0)));
    end if;
    if coalesce('energy:query' = any(scopes), false) then
      snapshot := case when coalesce('health:context' = any(scopes), false)
        then cut_log_private.agent_summary_snapshot(owner_id,today,today - 30,true,false)
        else cut_log_private.flexible_energy_snapshot(owner_id,today) end;
      if snapshot->>'status' <> '200' then return jsonb_build_object('status', 422, 'error', 'too_many_balance_records'); end if;
    end if;
    return jsonb_build_object('status', 200, 'date', today, 'tag_rows', tag_rows, 'energy_snapshot', snapshot);
  end if;

  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    return jsonb_build_object('status', 400, 'error', 'idempotency_key_required');
  end if;
  if (p_document - array['date','meal','marked','food_id','note','scene','expected_revision']) <> '{}'::jsonb
    or jsonb_typeof(p_document->'marked') is distinct from 'boolean'
    or not cut_log_private.agent_record_number(p_document->'expected_revision', 0, 2147483646, true)
    or (p_document ? 'scene' and not coalesce(p_document->>'scene' in ('occasion','social_meal','planned_treat','post_strength','post_basketball'), false))
    or (p_document ? 'note' and (jsonb_typeof(p_document->'note') is distinct from 'string' or char_length(p_document->>'note') > 500))
  then return jsonb_build_object('status', 400, 'error', 'invalid_meal_tag'); end if;
  marked := (p_document->>'marked')::boolean;
  if marked and coalesce(p_document->>'food_id', '') !~ '^[A-Za-z0-9_-]{1,80}$' then
    return jsonb_build_object('status', 400, 'error', 'saved_food_id_required');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 4173));
  request_key := 'flexible:' || p_key;
  signature := encode(sha256(convert_to(p_document::text,'UTF8')), 'hex');
  select * into previous from cut_log_private.agent_requests where user_id = owner_id and idem_key = request_key;
  if found then
    if previous.fingerprint <> signature then return jsonb_build_object('status', 409, 'error', 'idempotency_key_reused'); end if;
    return previous.response || jsonb_build_object('replayed', true);
  end if;

  select * into tag_row from public.fitness_rows where user_id = owner_id and kind = 'flexible_meal' and id = tag_id;
  if coalesce(tag_row.revision, 0) <> (p_document->>'expected_revision')::int then
    return jsonb_build_object('status', 409, 'error', 'revision_conflict', 'current_revision', coalesce(tag_row.revision, 0));
  end if;
  if marked then
    select jsonb_agg(f.id order by f.id) into anchors from public.fitness_rows f
      where f.user_id = owner_id and f.kind = 'food' and f.payload is not null
        and f.payload->>'day' = to_char(meal_day, 'YYYY-MM-DD') and f.payload->>'meal' = meal_slot;
    if anchors is null or not (anchors ? (p_document->>'food_id')) then
      return jsonb_build_object('status', 404, 'error', 'saved_meal_not_found');
    end if;
    next_payload := jsonb_build_object('day', meal_day, 'meal', meal_slot, 'foodIds', anchors,
      'note', coalesce(btrim(p_document->>'note'), case when exists (
        select 1 from jsonb_array_elements_text(tag_row.payload->'foodIds') as old(id) where anchors ? old.id
      ) then tag_row.payload->>'note' end, ''))
      || jsonb_strip_nulls(jsonb_build_object('scene', coalesce(p_document->>'scene', tag_row.payload->>'scene')));
  elsif tag_row.payload is not null then
    next_payload := tag_row.payload || jsonb_build_object('marked', false, 'note', '');
    if pg_column_size(next_payload) > 30000 then return jsonb_build_object('status', 422, 'error', 'too_many_meal_items'); end if;
  end if;
  if tag_row.payload is distinct from next_payload then
    insert into public.fitness_rows (user_id, kind, id, payload, revision, change_id, last_mutation)
    values (owner_id, 'flexible_meal', tag_id, next_payload, coalesce(tag_row.revision, 0) + 1,
      nextval('public.fitness_change_seq'::regclass), p_key)
    on conflict (user_id, kind, id) do update
      set payload = excluded.payload, revision = excluded.revision, change_id = excluded.change_id, last_mutation = excluded.last_mutation
    returning * into tag_row;
  end if;
  result := jsonb_build_object('status', 200, 'id', tag_id, 'date', meal_day, 'meal', meal_slot,
    'marked', marked, 'revision', coalesce(tag_row.revision, 0), 'note', case when marked then next_payload->>'note' end);
  insert into cut_log_private.agent_requests (user_id, idem_key, fingerprint, response)
    values (owner_id, request_key, signature, result);
  return result;
end
$$;

revoke all on function public.fitness_agent_flexible_meals(text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.fitness_agent_flexible_meals(text,text,jsonb,text) to anon;
notify pgrst, 'reload schema';
commit;
