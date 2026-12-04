-- Optional migration. Run schema.sql first. Provision a dedicated token per connector.
begin;
create schema if not exists cut_log_private;
revoke all on schema cut_log_private from public, anon, authenticated;

create table if not exists cut_log_private.agent_keys (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  expires_at timestamptz,
  revoked_at timestamptz,
  hour timestamptz,
  requests integer not null default 0
);
alter table cut_log_private.agent_keys add column if not exists can_log_workouts boolean not null default false;
alter table cut_log_private.agent_keys add column if not exists record_scopes text[] not null default '{}'::text[];

create table if not exists cut_log_private.agent_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  idem_key text not null,
  fingerprint text not null,
  meal_fingerprint text,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, idem_key)
);
create index if not exists fitness_agent_recent_meal
  on cut_log_private.agent_requests(user_id, meal_fingerprint, created_at desc);
create table if not exists cut_log_private.agent_previews (
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null references cut_log_private.agent_keys(token_hash) on delete cascade,
  idem_key text not null,
  fingerprint text not null,
  expires_at timestamptz not null,
  primary key (token_hash, idem_key)
);
alter table cut_log_private.agent_keys enable row level security;
alter table cut_log_private.agent_requests enable row level security;
alter table cut_log_private.agent_previews enable row level security;
revoke all on all tables in schema cut_log_private from public, anon, authenticated;
create index if not exists fitness_agent_food_day on public.fitness_rows (user_id, (payload->>'day'), id)
  where kind = 'food' and payload is not null;

-- Construct a valid native food row from connector quantities. Nutrition is supplied by the connector or the user.
create or replace function cut_log_private.agent_food(
  item jsonb, food_day text, food_meal text, food_time bigint
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  name text := btrim(item->>'name');
  unit text := btrim(item->>'unit');
  src text := coalesce(item->>'source', 'estimate');
  origin text := item->>'nutrition_origin';
  amount numeric;
  grams numeric;
  values_json jsonb;
  bounds_json jsonb;
  field text;
  value numeric;
  low_value numeric;
  high_value numeric;
begin
  if jsonb_typeof(item) is distinct from 'object' or name is null or length(name) not between 1 and 140
    or unit is null or length(unit) not between 1 and 16 or src not in ('estimate','label','manual')
    or jsonb_typeof(item->'amount') is distinct from 'number'
    or (origin is not null and origin not in ('packaged_label','weighed_database','portion_estimate','restaurant_estimate','image_estimate','user_supplied'))
    or (item->>'weight_basis' is not null and item->>'weight_basis' not in ('raw','cooked','dry','as_served'))
    or (item->>'estimated_portion' is not null and jsonb_typeof(item->'estimated_portion') <> 'boolean')
  then return null; end if;
  amount := (item->>'amount')::numeric;
  if amount <= 0 or amount > 10000 then return null; end if;
  if item->>'grams' is not null then
    if jsonb_typeof(item->'grams') is distinct from 'number' then return null; end if;
    grams := (item->>'grams')::numeric;
    if grams <= 0 or grams > 20000 then return null; end if;
  elsif unit = 'g' then grams := amount;
  end if;
  if unit = 'g' and grams is distinct from amount then return null; end if;

  foreach field in array array['kcal','protein_g','carbs_g','fat_g'] loop
    if jsonb_typeof(item->field) is distinct from 'number' then return null; end if;
    value := (item->>field)::numeric;
    if value < 0 or value > (case when field = 'kcal' then 20000 else 3000 end) then return null; end if;
    if item->>'range' is not null then
      if src <> 'estimate'
        or jsonb_typeof(item->'range'->'low'->field) is distinct from 'number'
        or jsonb_typeof(item->'range'->'high'->field) is distinct from 'number' then return null; end if;
      low_value := (item->'range'->'low'->>field)::numeric;
      high_value := (item->'range'->'high'->>field)::numeric;
      if low_value < 0 or low_value > value or high_value < value or high_value > (case when field = 'kcal' then 20000 else 3000 end)
      then return null; end if;
    end if;
  end loop;

  values_json := jsonb_build_object('kcal', item->'kcal', 'protein', item->'protein_g', 'carbs', item->'carbs_g', 'fat', item->'fat_g');
  if item->>'range' is not null then
    select jsonb_object_agg(
      side, jsonb_build_object('kcal', val->'kcal', 'protein', val->'protein_g', 'carbs', val->'carbs_g', 'fat', val->'fat_g')
    ) into bounds_json from jsonb_each(item->'range') as v(side, val) where side in ('low','high');
  end if;
  return jsonb_build_object(
    'name', name, 'amount', amount, 'unit', unit, 'grams', grams, 'estimatedPortion', coalesce((item->>'estimated_portion')::boolean, src = 'estimate'),
    'note', left(coalesce(item->>'note',''), 350), 'lookup', '', 'day', food_day, 'meal', food_meal, 'time', food_time,
    'spec', jsonb_strip_nulls(jsonb_build_object(
      'name', name, 'aliases', '[]'::jsonb, 'category', '其他', 'source', src, 'base', values_json,
      'defaultUnit', unit, 'defaultAmount', amount,
      'portions', case when grams is null then '{}'::jsonb else jsonb_build_object(unit, grams / amount) end,
      'bounds', bounds_json, 'note', '通过已授权的饮食 API 导入。'
    )) || jsonb_build_object('basisGrams', grams)
  ) || jsonb_strip_nulls(jsonb_build_object('weightBasis', item->'weight_basis','nutritionOrigin',origin));
end
$$;

-- Trim the same spacing characters as the REST contract before measuring labels.
create or replace function cut_log_private.agent_workout_label(value jsonb)
returns text language sql immutable set search_path = '' as $$
  select label from (select btrim(value #>> '{}',
    U&'\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') as label) trimmed
  where jsonb_typeof(value) = 'string' and char_length(label) between 1 and 100
    and (value #>> '{}') !~ U&'[\0001-\001F\007F-\009F]';
$$;

-- Match model.ts limits and translate to native keys. JSON null clears the field on correction.
create or replace function cut_log_private.agent_workout_measurements(document jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  measurements jsonb := '{}'::jsonb;
  field text;
  native_key text;
  minimum numeric;
  maximum numeric;
  value jsonb;
  quantity numeric;
  label text;
begin
  for field,native_key,minimum,maximum in values
    ('intensity','intensity',null::numeric,null::numeric),
    ('speed_kph','speedKph',0,50),
    ('grade_percent','gradePercent',-30,40),
    ('distance_km','distanceKm',0,300),
    ('device_calories','deviceCalories',null,null),
    ('active_calories_override','activeCaloriesOverride',0,5000),
    ('activity_name','activityName',null,null)
  loop
    value := document->field;
    if value is null then continue; end if;
    if value <> 'null'::jsonb then
      if minimum is not null then
        if jsonb_typeof(value) <> 'number' then return null; end if;
        quantity := (value #>> '{}')::numeric;
        if quantity not between minimum and maximum
          or (quantity = 0 and field in ('speed_kph','distance_km')) then return null; end if;
      elsif field = 'intensity' then
        if value #>> '{}' not in ('light','moderate','vigorous') then return null; end if;
      elsif field = 'activity_name' then
        label := cut_log_private.agent_workout_label(value);
        if label is null then return null; end if;
        value := to_jsonb(label);
      elsif field = 'device_calories' then
        if jsonb_typeof(value) <> 'object' then return null; end if;
        label := cut_log_private.agent_workout_label(value->'source');
        if (value - array['kcal','source','kind']) <> '{}'::jsonb or label is null
          or coalesce(value->>'kind','') not in ('active','total','unknown')
          or jsonb_typeof(value->'kcal') is distinct from 'number' then return null; end if;
        if (value->>'kcal')::numeric not between 0 and 5000 then return null; end if;
        value := jsonb_build_object('kcal',value->'kcal','source',label,'kind',value->'kind');
      end if;
    end if;
    measurements := measurements || jsonb_build_object(native_key,value);
  end loop;
  return measurements;
end
$$;
revoke all on function cut_log_private.agent_workout_label(jsonb),
  cut_log_private.agent_workout_measurements(jsonb) from public, anon, authenticated;

-- Normalize the connector's detailed moves, assigning a stable ID when no exact existing ID is provided.
create or replace function cut_log_private.agent_strength_details(details jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  move jsonb;
  normalized jsonb := '[]'::jsonb;
  sets jsonb;
  identity text;
  mode text;
begin
  if jsonb_typeof(details) is distinct from 'array' then return null; end if;
  if jsonb_array_length(details) > 25 then return null; end if;
  for move in select value from jsonb_array_elements(details) loop
    if jsonb_typeof(move) is distinct from 'object' or (move - array[
      'exerciseId','name','muscle','mode','variant','dumbbells','bar','sets']) <> '{}'::jsonb then return null; end if;
    mode := coalesce(move->>'mode','unknown');
    sets := coalesce(nullif(move->'sets','null'::jsonb),'[]'::jsonb);
    if jsonb_typeof(sets) is distinct from 'array' or (move->>'bar' is not null and mode <> 'plates') then return null; end if;
    if jsonb_array_length(sets) > 60 then return null; end if;
    if exists (select 1 from jsonb_array_elements(sets) as step(value)
      where jsonb_typeof(value) is distinct from 'object'
        or (value - array['weight','unit','reps','rir','warmup','note']) <> '{}'::jsonb) then return null; end if;
    select coalesce(jsonb_agg('{"weight":null,"unit":null,"reps":null}'::jsonb ||
      jsonb_strip_nulls(value) order by position), '[]'::jsonb) into sets
      from jsonb_array_elements(sets) with ordinality as step(value,position);
    identity := coalesce(move->>'exerciseId', 'muse_' || encode(sha256(convert_to(jsonb_build_array(
      lower(btrim(move->>'name')), move->>'muscle', mode, lower(btrim(coalesce(move->>'variant',''))),
      case when mode = 'dumbbell' then coalesce(move->>'dumbbells','2') end, move->'bar')::text,'UTF8')),'hex'));
    normalized := normalized || jsonb_build_array((move - 'sets') || jsonb_build_object('exerciseId',identity,
      'mode',mode,'variant',coalesce(move->>'variant',''),'sets',sets));
  end loop;
  if not cut_log_private.valid_strength_details(normalized) then return null; end if;
  return normalized;
end
$$;
revoke all on function cut_log_private.agent_strength_details(jsonb) from public, anon, authenticated;

-- Build the native workout payload from the reported session.
create or replace function cut_log_private.agent_workout(
  document jsonb, workout_day text, workout_time bigint
) returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  workout_kind text := document->>'kind';
  workout_note text := btrim(coalesce(document->>'note', ''));
  muscle_groups jsonb := coalesce(nullif(document->'muscles', 'null'::jsonb), '[]'::jsonb);
  exercises jsonb := coalesce(nullif(document->'exercises', 'null'::jsonb), '[]'::jsonb);
  checked_exercises jsonb := '[]'::jsonb;
  detail jsonb;
  role text := document->>'strength_role';
  exercise jsonb;
  exercise_name text;
  weight numeric;
  sets numeric;
  reps numeric;
  minutes numeric;
  measurements jsonb;
begin
  if workout_kind is null or workout_kind not in ('strength','basketball','running','incline','cycling','walking','treadmill','other')
    or (document->>'note' is not null and jsonb_typeof(document->'note') <> 'string')
    or length(workout_note) > 500 or workout_note ~ '[[:cntrl:]]'
    or jsonb_typeof(muscle_groups) <> 'array' or jsonb_typeof(exercises) <> 'array'
  then return null; end if;

  measurements := cut_log_private.agent_workout_measurements(document);
  if measurements is null then return null; end if;
  detail := cut_log_private.agent_strength_details(coalesce(nullif(document->'strength_details','null'::jsonb),'[]'::jsonb));
  if detail is null or (detail <> '[]'::jsonb and exercises <> '[]'::jsonb)
    or (role is not null and (workout_kind <> 'strength' or role not in ('auto','main','accessory')))
    or jsonb_array_length(muscle_groups) > 6 or jsonb_array_length(exercises) > 30
    or ((workout_kind = 'strength') is distinct from (muscle_groups <> '[]'::jsonb or exercises <> '[]'::jsonb or detail <> '[]'::jsonb))
    or exists (
      select 1 from jsonb_array_elements(muscle_groups) as group_entry(value)
      where jsonb_typeof(value) <> 'string' or value #>> '{}' not in ('chest','back','shoulders','legs','arms','core')
    )
  then return null; end if;

  if document->>'minutes' is not null then
    if jsonb_typeof(document->'minutes') <> 'number' then return null; end if;
    minutes := (document->>'minutes')::numeric;
    if minutes < 1 or minutes > 600 or minutes <> trunc(minutes) then return null; end if;
  end if;
  for exercise in select value from jsonb_array_elements(exercises) loop
    exercise_name := btrim(exercise->>'name');
    if jsonb_typeof(exercise) <> 'object' or jsonb_typeof(exercise->'name') is distinct from 'string'
      or length(exercise_name) not between 1 and 70 or exercise_name ~ '[[:cntrl:]]'
      or coalesce(exercise->>'unit','') not in ('lb','kg')
      or coalesce(exercise->>'muscle','') not in ('chest','back','shoulders','legs','arms','core')
      or jsonb_typeof(exercise->'weight') is distinct from 'number'
      or jsonb_typeof(exercise->'sets') is distinct from 'number'
      or jsonb_typeof(exercise->'reps') is distinct from 'number'
    then return null; end if;
    weight := (exercise->>'weight')::numeric;
    sets := (exercise->>'sets')::numeric;
    reps := (exercise->>'reps')::numeric;
    if weight < 0 or weight > 2500 or sets < 1 or sets > 100 or sets <> trunc(sets)
      or reps < 1 or reps > 300 or reps <> trunc(reps)
    then return null; end if;
    checked_exercises := checked_exercises || jsonb_build_array(jsonb_build_object(
      'name', exercise_name, 'muscle', exercise->>'muscle', 'weight', weight,
      'unit', exercise->>'unit', 'sets', sets, 'reps', reps
    ));
  end loop;
  return jsonb_build_object('day', workout_day, 'time', workout_time, 'kind', workout_kind,
    'muscles', muscle_groups, 'exercises', checked_exercises, 'minutes', minutes, 'note', workout_note)
    || jsonb_strip_nulls(measurements)
    || case when detail <> '[]'::jsonb then jsonb_build_object('strengthDetails',detail) else '{}'::jsonb end
    || jsonb_strip_nulls(jsonb_build_object('strengthRole',role));
end
$$;
revoke all on function cut_log_private.agent_workout(jsonb,text,bigint) from public, anon, authenticated;

-- Return bounded meal inputs within the existing food and energy scopes.
create or replace function cut_log_private.agent_meal_context(p_owner uuid, p_day date, p_meal text, p_scene text, p_enabled boolean, p_energy boolean)
returns jsonb language sql stable set search_path = '' as $$
  with settings as (
    select payload from public.fitness_rows
      where user_id = p_owner and kind = 'profile' and id = 'personal'
  ), selected as (
    (select * from public.fitness_rows r where p_enabled and r.user_id = p_owner and r.kind = 'food'
      and r.payload is not null and (r.payload->>'day' = p_day::text or
        (r.payload->>'meal' = p_meal and r.payload->>'day' between (p_day - 28)::text and (p_day - 1)::text))
      order by (r.payload->>'day' = p_day::text) desc, r.change_id desc limit 1400)
    union all
    (select * from public.fitness_rows r where p_enabled and r.user_id = p_owner and r.kind = 'flexible_meal'
      and r.payload->>'meal' = p_meal and r.payload->>'day' between (p_day - 28)::text and p_day::text
      order by r.change_id desc limit 40)
    union all
    (select * from public.fitness_rows r where p_enabled and p_energy and r.user_id = p_owner and r.kind = 'workout'
      and r.payload->>'day' = p_day::text order by r.change_id desc limit 100)
    union all
    (select * from public.fitness_rows r where p_enabled and p_energy and r.user_id = p_owner
      and r.kind = 'weight' and r.payload is not null and r.id <= p_day::text
      order by r.id desc limit 1)
    union all
    (select * from public.fitness_rows r where p_enabled and p_energy and r.user_id = p_owner
      and r.kind = 'food_day' and r.id = p_day::text and r.payload is not null)
  )
  select jsonb_build_object(
    'enabled', p_enabled, 'scene', p_scene, 'today', (now() at time zone 'America/Los_Angeles')::date,
    'cursor', coalesce((select max(r.change_id) from public.fitness_rows r where r.user_id = p_owner), 0)::text,
    'policy', jsonb_build_object(
      'auto', (select payload->'flexibleAuto' from settings) is distinct from 'false'::jsonb,
      'threshold', (select payload->'flexibleThresholdKcal' from settings),
      'target', (select payload#>'{target,kcal}' from selected where kind = 'food_day'),
      'profile', case when p_energy then (
        select jsonb_object_agg(key,value) from settings, lateral jsonb_each(payload)
        where key in ('age','sex','height','weight','protein','fat','deficitLower','deficitUpper','energyCalibrations')
      ) end),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
      'kind', r.kind, 'id', r.id, 'revision', r.revision, 'cursor', r.change_id,
      'payload', (select jsonb_object_agg(key,value) from jsonb_each(r.payload)
        where key = any(case r.kind
          when 'food' then array['day','meal','name','amount','unit','grams','spec','mealScene']
          when 'workout' then array['day','kind','minutes','intensity','speedKph','gradePercent','distanceKm','deviceCalories','activeCaloriesOverride']
          when 'weight' then array['day','kg']
          when 'food_day' then array['day','target']
          else array['day','meal','scene','marked','source']
        end)))) from selected r), '[]'::jsonb))
$$;
revoke all on function cut_log_private.agent_meal_context(uuid,date,text,text,boolean,boolean) from public, anon, authenticated;

create or replace function public.fitness_agent_request(
  p_token text, p_action text, p_document jsonb, p_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
<<request_state>>
declare
  digest text;
  owner_id uuid;
  bucket timestamptz := date_trunc('hour', now(), 'UTC');
  workout_allowed boolean;
  energy_allowed boolean;
  assessment_current boolean;
  current_day text := to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM-DD');
  food_day text;
  food_meal text;
  record_id text;
  fingerprint text;
  meal_fingerprint text;
  existing cut_log_private.agent_requests%rowtype;
  current_row public.fitness_rows%rowtype;
  result jsonb;
  item jsonb;
  payload jsonb;
  items jsonb := '[]'::jsonb;
  built jsonb := '[]'::jsonb;
  pace bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  page_limit integer;
  after_id text;
  source_type text;
  meal_intent text := p_document->>'meal_intent';
  meal_scene text := p_document->>'meal_scene';
  flexible_enabled boolean;
  preview_fingerprint text;
  tag_row public.fitness_rows%rowtype;
  tag_payload jsonb;
  tag_id text;
  tag_anchors jsonb;
  selected_marker boolean;
  selected_automatic boolean := false;
begin
  if p_token is null or p_token !~ '^cut_[A-Za-z0-9_-]{43}$' then
    return jsonb_build_object('status',401,'error','invalid_token');
  end if;
  digest := encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  update cut_log_private.agent_keys as k
    set hour = bucket, requests = case when k.hour = bucket then k.requests + 1 else 1 end
    where k.token_hash = digest and k.revoked_at is null and (k.expires_at is null or k.expires_at > now())
      and (k.hour is distinct from bucket or k.requests < 160)
    returning k.user_id, k.can_log_workouts, coalesce('energy:query' = any(k.record_scopes), false)
    into owner_id, workout_allowed, energy_allowed;
  if owner_id is null then
    if exists (select 1 from cut_log_private.agent_keys as k where k.token_hash = digest and k.revoked_at is null
      and (k.expires_at is null or k.expires_at > now())) then
      return jsonb_build_object('status',429,'error','rate_limit_exceeded');
    end if;
    return jsonb_build_object('status',401,'error','invalid_token');
  end if;
  if jsonb_typeof(p_document) is distinct from 'object' or pg_column_size(p_document) > 40000
    or p_action is null or p_action not in ('list','get','preview','assess_food','create','update','delete','create_workout') then
    return jsonb_build_object('status',400,'error','invalid_request');
  end if;
  if p_action = 'create_workout' and not workout_allowed then
    return jsonb_build_object('status',403,'error','workout_scope_required');
  end if;

  food_day := coalesce(p_document->>'date', current_day);
  food_meal := p_document->>'meal';
  record_id := p_document->>'id';
  if food_day !~ '^\d{4}-\d{2}-\d{2}$' or food_day > current_day
    or (food_meal is not null and food_meal not in ('breakfast','lunch','dinner','snack')) then
    return jsonb_build_object('status',400,'error','invalid_date_or_meal');
  end if;
  begin
    if to_char(food_day::date, 'YYYY-MM-DD') <> food_day then return jsonb_build_object('status',400,'error','invalid_date'); end if;
  exception when datetime_field_overflow or invalid_datetime_format then
    return jsonb_build_object('status',400,'error','invalid_date');
  end;
  if p_action = 'list' then
    if p_document->>'limit' is not null and (p_document->>'limit') !~ '^\d{1,3}$' then
      return jsonb_build_object('status',400,'error','invalid_limit');
    end if;
    page_limit := least(100, greatest(1, coalesce((p_document->>'limit')::int, 50)));
    after_id := coalesce(p_document->>'after', '');
    select coalesce(jsonb_agg(to_jsonb(entry) order by entry.id), '[]'::jsonb) into items
      from (select f.id,f.revision,f.payload from public.fitness_rows as f
      where f.user_id = owner_id and f.kind = 'food' and f.payload->>'day' = food_day and f.id > after_id
      order by f.id limit page_limit + 1) as entry;
    return jsonb_build_object('status',200,'rows',items - page_limit,
      'next_cursor', case when jsonb_array_length(items) > page_limit then items->(page_limit-1)->>'id' else null end);
  end if;

  if p_action in ('get','update','delete') and (record_id is null or record_id !~ '^[A-Za-z0-9_-]{1,80}$') then
    return jsonb_build_object('status',400,'error','invalid_id');
  end if;
  if p_action = 'get' then
    select f.* into current_row from public.fitness_rows as f
      where f.user_id = owner_id and f.kind = 'food' and f.id = record_id and f.payload is not null;
    if current_row.id is null then return jsonb_build_object('status',404,'error','record_not_found'); end if;
    return jsonb_build_object('status',200,'rows',jsonb_build_array(to_jsonb(current_row)));
  end if;
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{16,128}$' then
    return jsonb_build_object('status',400,'error','idempotency_key_required');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 4173));

  if p_action in ('preview','assess_food','create') then
    source_type := coalesce(p_document->>'input_type','text');
    if food_meal is null or source_type not in ('text','voice','photo') or jsonb_typeof(p_document->'items') is distinct from 'array' then
      return jsonb_build_object('status',400,'error','invalid_meal_or_items');
    end if;
    if jsonb_array_length(p_document->'items') not between 1 and 24 then
      return jsonb_build_object('status',400,'error','invalid_item_count');
    end if;
    if (p_document ? 'meal_intent' and not coalesce(meal_intent in ('flexible','regular','uncertain'), false))
      or (p_document ? 'meal_scene' and not coalesce(meal_scene in ('occasion','social_meal','planned_treat','post_strength','post_basketball'), false))
      or (p_document ? 'meal_addition' and jsonb_typeof(p_document->'meal_addition') is distinct from 'boolean')
      or (p_document ? 'flexible_mark' and jsonb_typeof(p_document->'flexible_mark') is distinct from 'boolean')
      or (meal_intent = 'regular' and p_document->'flexible_mark' = 'true'::jsonb)
    then return jsonb_build_object('status',400,'error','invalid_meal_intent'); end if;
    select coalesce((select r.payload->'smartFlexibleMeals' from public.fitness_rows r
      where r.user_id = owner_id and r.kind = 'profile' and r.id = 'personal') <> 'false'::jsonb, true)
      into flexible_enabled;
    for item in select value from jsonb_array_elements(p_document->'items') loop
      payload := cut_log_private.agent_food(item, food_day, food_meal, pace + jsonb_array_length(built));
      if payload is null or (source_type = 'photo' and payload->'spec'->>'source' <> 'estimate') then
        return jsonb_build_object('status',400,'error','invalid_food_or_photo_source');
      end if;
      built := built || jsonb_build_array(payload);
    end loop;
    -- Multi-turn additions reuse only a scene documented on the same meal slot.
    if flexible_enabled and meal_scene is null and p_document->'meal_addition' = 'true'::jsonb then
      select r.payload->>'mealScene' into meal_scene from public.fitness_rows r
        where r.user_id = owner_id and r.kind = 'food' and r.payload->>'day' = food_day and r.payload->>'meal' = food_meal
          and r.payload->>'mealScene' in ('occasion','social_meal','planned_treat','post_strength','post_basketball')
        order by r.change_id desc limit 1;
    end if;
    if p_action = 'assess_food' then
      return jsonb_build_object('status',200,'rows',(select jsonb_agg(jsonb_build_object('payload', b))
        from jsonb_array_elements(built) as x(b)),
        'meal_context',cut_log_private.agent_meal_context(owner_id,food_day::date,food_meal,meal_scene,flexible_enabled,energy_allowed));
    end if;
  end if;
  if p_action = 'create_workout' then
    payload := cut_log_private.agent_workout(p_document, food_day, pace);
    if payload is null then return jsonb_build_object('status',400,'error','invalid_workout'); end if;
  end if;

  -- The same key is only reusable for the same normalized operation.
  fingerprint := encode(sha256(convert_to(
    (case when p_action = 'preview' then 'create' else p_action end) ||
    ((p_document - 'confirmed' - 'preview' - 'allow_duplicate' - 'automatic_label' - 'automatic_cursor') ||
      case when p_action in ('preview','create','create_workout') then jsonb_build_object('date', food_day) else '{}'::jsonb end)::text,
    'UTF8')), 'hex');
  -- The confirmation choice may change on an unchanged photo preview.
  if p_action in ('preview','create') then
    preview_fingerprint := encode(sha256(convert_to('create' ||
      ((p_document - 'confirmed' - 'preview' - 'allow_duplicate' - 'flexible_mark' - 'automatic_label' - 'automatic_cursor')
        || jsonb_build_object('date', food_day))::text, 'UTF8')), 'hex');
  end if;
  select * into existing from cut_log_private.agent_requests as r where r.user_id = owner_id and r.idem_key = p_key;
  if existing.idem_key is not null then
    if existing.fingerprint <> fingerprint then return jsonb_build_object('status',409,'error','idempotency_key_reused'); end if;
    return existing.response || jsonb_build_object('status',200,'replayed',true);
  end if;

  if p_action = 'preview' then
    delete from cut_log_private.agent_previews where token_hash = digest and expires_at <= now();
    insert into cut_log_private.agent_previews(user_id, token_hash, idem_key, fingerprint, expires_at)
      values(owner_id,digest,p_key,preview_fingerprint,now() + interval '20 minutes')
    on conflict (token_hash,idem_key) do update set fingerprint = excluded.fingerprint, expires_at = excluded.expires_at;
    return jsonb_build_object('status',200,'preview',true,'rows',(select jsonb_agg(jsonb_build_object('payload', b))
      from jsonb_array_elements(built) as x(b)),
      'meal_context', cut_log_private.agent_meal_context(owner_id,food_day::date,food_meal,meal_scene,flexible_enabled,energy_allowed));
  end if;

  if p_action = 'create_workout' then
    insert into public.fitness_rows(user_id,kind,id,payload,revision,change_id,last_mutation)
      values(owner_id,'workout',gen_random_uuid()::text,payload,1,
        nextval('public.fitness_change_seq'::regclass),p_key) returning * into current_row;
    result := jsonb_build_object('status',201,'id',current_row.id,'date',food_day,'kind',payload->>'kind',
      'revision',current_row.revision) || jsonb_strip_nulls(jsonb_build_object(
      'minutes',payload->'minutes','intensity',payload->'intensity','speed_kph',payload->'speedKph',
      'grade_percent',payload->'gradePercent','distance_km',payload->'distanceKm','device_calories',payload->'deviceCalories',
      'active_calories_override',payload->'activeCaloriesOverride','activity_name',payload->'activityName'))
      || case when payload->>'kind' = 'strength' then jsonb_build_object('strength_role',coalesce(payload->>'strengthRole','auto'),
        'strength_details',coalesce(payload->'strengthDetails','[]'::jsonb)) else '{}'::jsonb end;
  elsif p_action = 'create' then
    if source_type = 'photo' and (
      (p_document->'confirmed') is distinct from 'true'::jsonb or not exists (
        select 1 from cut_log_private.agent_previews where token_hash = digest and idem_key = p_key
          and request_state.preview_fingerprint = agent_previews.fingerprint and expires_at > now()
      )) then return jsonb_build_object('status',409,'error','photo_confirmation_required'); end if;

    -- A second key cannot silently record an identical meal a few seconds later.
    select encode(sha256(convert_to(food_day || food_meal || jsonb_agg(signature order by signature::text)::text,'UTF8')), 'hex')
    into meal_fingerprint
    from (select jsonb_build_array(lower(b->>'name'),b->'amount',b->'unit',b->'grams',b->'spec'->'base') || case when b ? 'weightBasis' then jsonb_build_array(b->'weightBasis') else '[]'::jsonb end as signature
      from jsonb_array_elements(built) as x(b)) as normalized;
    if (p_document->'allow_duplicate') is distinct from 'true'::jsonb and exists (
      select 1 from cut_log_private.agent_requests as r where r.user_id = owner_id
        and r.meal_fingerprint = request_state.meal_fingerprint and r.created_at > now() - interval '10 minutes'
    ) then return jsonb_build_object('status',409,'error','duplicate_meal'); end if;

    assessment_current := p_document->>'automatic_cursor' is not null and p_document->>'automatic_cursor' =
      coalesce((select max(r.change_id) from public.fitness_rows r where r.user_id = owner_id), 0)::text;
    for payload in select value from jsonb_array_elements(built) loop
      if source_type = 'photo' and not (payload ? 'nutritionOrigin') then
        payload := payload || jsonb_build_object('nutritionOrigin','image_estimate');
      end if;
      if flexible_enabled and p_document ? 'meal_scene' then payload := payload || jsonb_build_object('mealScene',meal_scene); end if;
      insert into public.fitness_rows(user_id,kind,id,payload,revision,change_id,last_mutation)
        values(owner_id,'food',gen_random_uuid()::text,payload,1,
          nextval('public.fitness_change_seq'::regclass),p_key) returning * into current_row;
      items := items || jsonb_build_array(to_jsonb(current_row));
    end loop;
    result := jsonb_build_object('status',201,'rows',items);
    selected_automatic := (p_document->'automatic_label') is not distinct from 'true'::jsonb
      and flexible_enabled and meal_intent is null
      and (assessment_current or (not (p_document ? 'automatic_cursor') and meal_scene in ('occasion','social_meal','planned_treat')))
      and not (p_document ? 'flexible_mark')
      and not exists (select 1 from public.fitness_rows r where r.user_id = owner_id and r.kind = 'profile'
        and r.id = 'personal' and r.payload->'flexibleAuto' = 'false'::jsonb)
      and not exists (select 1 from public.fitness_rows r where r.user_id = owner_id
        and r.kind = 'flexible_meal' and r.id = food_day || '-' || food_meal and r.payload is not null)
      and (assessment_current or not exists (select 1 from public.fitness_rows r where r.user_id = owner_id and r.kind = 'workout'
        and r.payload->>'day' = food_day and r.payload->>'kind' in ('strength','basketball')));
    selected_marker := case
      when p_document ? 'flexible_mark' then (p_document->>'flexible_mark')::boolean
      when selected_automatic or (flexible_enabled and meal_intent = 'flexible') then true
      when flexible_enabled and meal_intent = 'regular' then false
    end;
    if selected_marker is not null then
      tag_id := food_day || '-' || food_meal;
      select * into tag_row from public.fitness_rows r where r.user_id = owner_id and r.kind = 'flexible_meal' and r.id = tag_id;
      if selected_marker or tag_row.payload is null or tag_row.payload->'marked' = 'false'::jsonb then
        select jsonb_agg(r.id order by r.id) into tag_anchors from public.fitness_rows r
          where r.user_id = owner_id and r.kind = 'food' and r.payload->>'day' = food_day and r.payload->>'meal' = food_meal;
        tag_payload := jsonb_build_object('day',food_day,'meal',food_meal,'foodIds',tag_anchors,
          'note',coalesce(tag_row.payload->>'note',''))
          || jsonb_strip_nulls(jsonb_build_object('scene',coalesce(meal_scene,tag_row.payload->>'scene')))
          || case when selected_automatic then jsonb_build_object('source','automatic') else '{}'::jsonb end
          || case when selected_marker then '{}'::jsonb else jsonb_build_object('marked',false) end;
        if tag_row.payload is distinct from tag_payload then
          insert into public.fitness_rows(user_id,kind,id,payload,revision,change_id,last_mutation)
          values(owner_id,'flexible_meal',tag_id,tag_payload,coalesce(tag_row.revision,0)+1,
            nextval('public.fitness_change_seq'::regclass),p_key)
          on conflict (user_id,kind,id) do update set payload=excluded.payload, revision=excluded.revision,
            change_id=excluded.change_id, last_mutation=excluded.last_mutation
          returning * into tag_row;
        end if;
        if selected_marker then result := result || jsonb_build_object('flexible_meal',
          jsonb_build_object('marked',true,'id',tag_id,'revision',tag_row.revision,
            'source',case when selected_automatic then 'automatic' else 'manual' end)); end if;
      end if;
    end if;
    delete from cut_log_private.agent_previews where token_hash = digest and idem_key = p_key;
  else
    select * into current_row from public.fitness_rows
      where user_id = owner_id and kind = 'food' and id = record_id and fitness_rows.payload is not null;
    if current_row.id is null then return jsonb_build_object('status',404,'error','record_not_found'); end if;
    if jsonb_typeof(p_document->'revision') is distinct from 'number' or (p_document->>'revision')::numeric <> current_row.revision then
      return jsonb_build_object('status',409,'error','revision_conflict','current_revision',current_row.revision);
    end if;
    payload := null;
    if p_action = 'update' then
      payload := cut_log_private.agent_food(p_document->'item',coalesce(p_document->>'date',current_row.payload->>'day'),
        coalesce(food_meal,current_row.payload->>'meal'),(current_row.payload->>'time')::bigint);
      if payload is null then return jsonb_build_object('status',400,'error','invalid_item'); end if;
      if payload->>'day' = current_row.payload->>'day' and payload->>'meal' = current_row.payload->>'meal' and current_row.payload ? 'mealScene' then
        payload := payload || jsonb_build_object('mealScene',current_row.payload->'mealScene');
      end if;
    end if;
    update public.fitness_rows as f set payload = request_state.payload, revision = f.revision + 1,
      change_id = nextval('public.fitness_change_seq'::regclass), last_mutation = p_key
      where f.user_id = owner_id and f.kind = 'food' and f.id = record_id returning f.* into current_row;
    result := case when p_action = 'delete' then jsonb_build_object('status',200,'deleted',record_id,'revision',current_row.revision)
      else jsonb_build_object('status',200,'rows',jsonb_build_array(to_jsonb(current_row))) end;
  end if;
  insert into cut_log_private.agent_requests as r (user_id,idem_key,fingerprint,meal_fingerprint,response)
    values(owner_id,p_key,fingerprint,meal_fingerprint,result);
  return result;
end
$$;

revoke all on function public.fitness_agent_request(text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.fitness_agent_request(text,text,jsonb,text) to anon;
commit;
