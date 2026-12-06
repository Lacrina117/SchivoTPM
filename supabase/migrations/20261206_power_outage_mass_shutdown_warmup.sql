-- =============================================================================
-- SCHIVO 360 — PARO MASIVO Y RECUPERACIÓN CON WARM-UP POR FALLA ELÉCTRICA
-- Controls:
--   1. Extends `public.assets` (machines) states & warm-up traceability columns
--   2. Server-authoritative `started_at` on `public.plant_incidents` (immutable)
--   3. Creates `public.machine_power_downtime_logs` with Zero Trust RLS
--   4. Updates `sync_asset_downtime_timestamps()` to preserve continuous downtime
--      across `Detenida por Planta` -> `En Warm-Up`
--   5. Server-side RPCs in `private_security` + thin SECURITY INVOKER façades in `public`:
--        - `activate_power_outage_shutdown(p_incident_id, p_session_token)`
--        - `resolve_power_outage_incident(p_incident_id, p_password, p_resolution_notes, p_warmup_decisions, p_session_token)`
--        - `complete_machine_warmup(p_machine_id, p_session_token)`
--   6. Strict SET search_path = public, pg_temp; & immutable audit_logs / e-signatures
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND `public.assets` (MACHINES) WITH STATES & WARM-UP COLUMNS
-- -----------------------------------------------------------------------------
alter table public.assets
  add column if not exists warmup_requirement text not null default 'none',
  add column if not exists active_plant_incident_id text references public.plant_incidents(id) on delete set null,
  add column if not exists warmup_started_at timestamptz,
  add column if not exists downtime_started_at timestamptz;

-- Ensure clean status & warmup_requirement CHECK constraints on public.assets
alter table public.assets drop constraint if exists assets_status_check;
alter table public.assets drop constraint if exists chk_assets_status_valid;
alter table public.assets
  add constraint chk_assets_status_valid
  check (
    status in (
      'Operativa',
      'Advertencia',
      'Con Falla',
      'Detenida / Con Falla',
      'Detenida por Planta',
      'En Warm-Up'
    )
  );

alter table public.assets drop constraint if exists assets_warmup_requirement_check;
alter table public.assets drop constraint if exists chk_assets_warmup_requirement;
alter table public.assets
  add constraint chk_assets_warmup_requirement
  check (warmup_requirement in ('none', 'supervisor_requested', 'mandatory'));

create index if not exists idx_assets_active_plant_incident
  on public.assets (active_plant_incident_id)
  where active_plant_incident_id is not null;

-- Idempotent compatibility if an environment mirrors `public.machines`
alter table if exists public.machines
  add column if not exists warmup_requirement text not null default 'none',
  add column if not exists active_plant_incident_id text,
  add column if not exists warmup_started_at timestamptz,
  add column if not exists downtime_started_at timestamptz;

-- -----------------------------------------------------------------------------
-- 2. SERVER-AUTHORITATIVE `started_at` ON `public.plant_incidents`
-- -----------------------------------------------------------------------------
alter table public.plant_incidents
  add column if not exists started_at timestamptz;

update public.plant_incidents
set started_at = coalesce(created_at, now())
where started_at is null;

alter table public.plant_incidents
  alter column started_at set default now(),
  alter column started_at set not null;

create or replace function public.sync_plant_incident_server_start()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.started_at := now();
  elsif tg_op = 'UPDATE' then
    -- Immutable server start timestamp so client clocks cannot spoof outage duration
    new.started_at := old.started_at;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_plant_incidents_server_start on public.plant_incidents;
create trigger trg_plant_incidents_server_start
  before insert or update on public.plant_incidents
  for each row
  execute function public.sync_plant_incident_server_start();

-- Allow all authenticated plant personnel to read plant-wide power outages (`apagon_luz`)
-- even when declared by Calidad and viewed from Maquinado (or vice versa)
drop policy if exists plant_incidents_select_scoped on public.plant_incidents;
create policy plant_incidents_select_scoped
  on public.plant_incidents
  for select
  to anon, authenticated
  using (
    private_security._actor_can_access_department(department)
    or (private_security._has_valid_session() and type = 'apagon_luz')
  );

drop policy if exists plant_incidents_update_supervisor on public.plant_incidents;
create policy plant_incidents_update_supervisor
  on public.plant_incidents
  for update
  to anon, authenticated
  using (
    private_security._actor_is_supervisor()
    and (
      private_security._actor_can_access_department(department)
      or type = 'apagon_luz'
    )
  )
  with check (
    private_security._actor_is_supervisor()
    and (
      private_security._actor_can_access_department(department)
      or type = 'apagon_luz'
    )
  );

-- -----------------------------------------------------------------------------
-- 3. UPDATE `sync_asset_downtime_timestamps()` TRIGGER FOR CONTINUOUS DOWNTIME
-- -----------------------------------------------------------------------------
create or replace function public.sync_asset_downtime_timestamps()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.status in ('Con Falla', 'Detenida / Con Falla', 'Detenida por Planta', 'En Warm-Up') then
    if tg_op = 'UPDATE'
       and old.status in ('Con Falla', 'Detenida / Con Falla', 'Detenida por Planta', 'En Warm-Up')
       and old.downtime_started_at is not null then
      -- Preserve continuous downtime_started_at (e.g. Detenida por Planta -> En Warm-Up)
      new.downtime_started_at := coalesce(new.downtime_started_at, old.downtime_started_at);
    else
      new.downtime_started_at := coalesce(new.downtime_started_at, now());
    end if;

    if new.status = 'En Warm-Up' then
      new.warmup_started_at := coalesce(new.warmup_started_at, now());
    elsif new.status in ('Con Falla', 'Detenida / Con Falla') then
      new.warmup_requirement := 'none';
      new.warmup_started_at := null;
      new.active_plant_incident_id := null;
    end if;
  else
    new.downtime_started_at := null;
    new.active_fault_description := null;
    new.warmup_requirement := 'none';
    new.active_plant_incident_id := null;
    new.warmup_started_at := null;
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- 4. CREATE `public.machine_power_downtime_logs` WITH ZERO TRUST RLS
-- -----------------------------------------------------------------------------
create table if not exists public.machine_power_downtime_logs (
  id uuid primary key default gen_random_uuid(),
  plant_incident_id text not null references public.plant_incidents(id) on delete cascade,
  machine_id text not null references public.assets(id) on delete cascade,
  department text not null default 'Maquinado',
  outage_started_at timestamptz not null default now(),
  outage_resolved_at timestamptz,
  warmup_requirement text not null default 'none'
    check (warmup_requirement in ('none', 'supervisor_requested', 'mandatory')),
  warmup_decision_by_id text,
  warmup_decision_by_name text,
  warmup_status text not null default 'not_required'
    check (warmup_status in ('not_required', 'bypassed_by_supervisor', 'pending', 'completed')),
  warmup_started_at timestamptz,
  warmup_completed_at timestamptz,
  completed_by_id text,
  completed_by_name text,
  outage_minutes integer not null default 0 check (outage_minutes >= 0),
  warmup_minutes integer not null default 0 check (warmup_minutes >= 0),
  total_downtime_minutes integer not null default 0 check (total_downtime_minutes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_mpdl_plant_incident
  on public.machine_power_downtime_logs (plant_incident_id);

create index if not exists idx_mpdl_machine_started
  on public.machine_power_downtime_logs (machine_id, outage_started_at desc);

create index if not exists idx_mpdl_department
  on public.machine_power_downtime_logs (department);

alter table public.machine_power_downtime_logs enable row level security;

drop policy if exists mpdl_select_scoped on public.machine_power_downtime_logs;
create policy mpdl_select_scoped
  on public.machine_power_downtime_logs
  for select
  to anon, authenticated
  using (private_security._actor_can_access_department(department));

drop policy if exists mpdl_insert_supervisor on public.machine_power_downtime_logs;
create policy mpdl_insert_supervisor
  on public.machine_power_downtime_logs
  for insert
  to anon, authenticated
  with check (
    private_security._actor_is_supervisor()
    and private_security._actor_can_access_department(department)
  );

drop policy if exists mpdl_update_supervisor on public.machine_power_downtime_logs;
create policy mpdl_update_supervisor
  on public.machine_power_downtime_logs
  for update
  to anon, authenticated
  using (
    private_security._actor_is_supervisor()
    and private_security._actor_can_access_department(department)
  )
  with check (
    private_security._actor_is_supervisor()
    and private_security._actor_can_access_department(department)
  );

-- Add to supabase_realtime publication if not already present
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'machine_power_downtime_logs'
     ) then
    alter publication supabase_realtime add table public.machine_power_downtime_logs;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. INTERNAL HELPER: HUMAN SPANISH DURATION FORMATTER
-- -----------------------------------------------------------------------------
create or replace function private_security._format_minutes_es(p_minutes integer)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_safe integer := greatest(0, coalesce(p_minutes, 0));
  v_hrs integer := v_safe / 60;
  v_rem integer := v_safe % 60;
begin
  if v_hrs = 0 then
    return v_rem || ' min';
  elsif v_rem = 0 then
    return v_hrs || 'h';
  else
    return v_hrs || 'h ' || lpad(v_rem::text, 2, '0') || 'm';
  end if;
end;
$$;
revoke all on function private_security._format_minutes_es(integer) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. RPC 1: ACTIVATE AUTOMATIC MASS SHUTDOWN ON POWER OUTAGE
-- -----------------------------------------------------------------------------
create or replace function private_security.activate_power_outage_shutdown(
  p_incident_id text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(
    nullif(trim(coalesce(p_session_token, '')), ''),
    private_security._get_request_session_token()
  );
  v_actor public.profiles%rowtype;
  v_incident public.plant_incidents%rowtype;
  v_asset public.assets%rowtype;
  v_now timestamptz := now();
  v_affected_names text[] := array[]::text[];
  v_protected_names text[] := array[]::text[];
  v_affected_count integer := 0;
  v_protected_count integer := 0;
  v_log_id text;
  v_prior_log public.machine_power_downtime_logs%rowtype;
  v_prior_warmup_mins integer := 0;
  v_prior_total_mins integer := 0;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada.');
  end if;

  if v_actor.role not in ('super_admin', 'admin', 'supervisor') then
    return jsonb_build_object(
      'ok', false,
      'error', 'Solo Líderes (Maquinado o Calidad) y Administradores pueden activar paros por falla eléctrica.'
    );
  end if;

  if v_actor.role <> 'super_admin'
     and v_actor.department not in ('Maquinado', 'Calidad', 'Mantenimiento') then
    return jsonb_build_object(
      'ok', false,
      'error', 'Tu departamento no tiene autorización para activar paro eléctrico en Maquinado.'
    );
  end if;

  select * into v_incident
  from public.plant_incidents
  where id = trim(coalesce(p_incident_id, ''))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Incidencia de planta no encontrada.');
  end if;

  if v_incident.type <> 'apagon_luz' then
    return jsonb_build_object('ok', false, 'error', 'Esta incidencia no corresponde a falla eléctrica.');
  end if;

  -- Process all active CNC machines in Maquinado (GROB, Nakamura-Tome, and other active equipment)
  for v_asset in
    select *
    from public.assets
    where coalesce(is_active, true) = true
      and department = 'Maquinado'
    order by code
    for update
  loop
    -- CRITICAL PROTECTION RULE: Never overwrite machines already in mechanical fault (`Con Falla`)
    if v_asset.status in ('Con Falla', 'Detenida / Con Falla') then
      v_protected_count := v_protected_count + 1;
      v_protected_names := array_append(v_protected_names, v_asset.name);
      continue;
    end if;

    -- Skip if already attached to this exact incident (idempotent safety)
    if v_asset.status = 'Detenida por Planta' and v_asset.active_plant_incident_id = v_incident.id then
      continue;
    end if;

    -- Close any previous open/pending Warm-Up log if a second blackout hit during Warm-Up
    if v_asset.status = 'En Warm-Up' then
      select * into v_prior_log
      from public.machine_power_downtime_logs
      where machine_id = v_asset.id
        and warmup_status = 'pending'
      order by outage_started_at desc
      limit 1
      for update;

      if found then
        v_prior_warmup_mins := greatest(
          0,
          round(extract(epoch from (v_now - coalesce(v_prior_log.warmup_started_at, v_prior_log.outage_resolved_at, v_now))) / 60.0)::integer
        );
        v_prior_total_mins := greatest(
          v_prior_log.outage_minutes + v_prior_warmup_mins,
          round(extract(epoch from (v_now - v_prior_log.outage_started_at)) / 60.0)::integer
        );
        update public.machine_power_downtime_logs
        set
          warmup_status = 'completed',
          warmup_completed_at = v_now,
          completed_by_id = v_actor.employee_number,
          completed_by_name = 'Interrumpido por nuevo apagón',
          warmup_minutes = v_prior_warmup_mins,
          total_downtime_minutes = v_prior_total_mins,
          updated_at = v_now
        where id = v_prior_log.id;
      end if;
    end if;

    -- Put machine into `Detenida por Planta` with server timestamp `now()`
    update public.assets
    set
      status = 'Detenida por Planta',
      active_plant_incident_id = v_incident.id,
      downtime_started_at = v_now,
      warmup_requirement = 'none',
      warmup_started_at = null,
      active_fault_description = 'Detenida por falla eléctrica / bajón de luz en planta',
      updated_at = v_now
    where id = v_asset.id;

    -- Create machine-level power downtime traceability log (idempotent per incident + machine)
    if not exists (
      select 1
      from public.machine_power_downtime_logs
      where plant_incident_id = v_incident.id
        and machine_id = v_asset.id
    ) then
      insert into public.machine_power_downtime_logs (
        plant_incident_id,
        machine_id,
        department,
        outage_started_at,
        warmup_requirement,
        warmup_status,
        outage_minutes,
        warmup_minutes,
        total_downtime_minutes,
        created_at,
        updated_at
      ) values (
        v_incident.id,
        v_asset.id,
        coalesce(v_asset.department, 'Maquinado'),
        v_now,
        'none',
        'not_required',
        0,
        0,
        0,
        v_now,
        v_now
      );
    end if;

    v_affected_count := v_affected_count + 1;
    v_affected_names := array_append(v_affected_names, v_asset.name);
  end loop;

  -- Record immutable audit log entry with clean Spanish description
  v_log_id := 'LOG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 9));
  insert into public.audit_logs (
    id,
    server_timestamp,
    actor_id,
    actor_name,
    actor_role,
    department,
    action_type,
    entity_type,
    entity_id,
    old_value,
    new_value,
    reason
  ) values (
    v_log_id,
    v_now,
    v_actor.employee_number,
    v_actor.full_name,
    v_actor.role,
    coalesce(v_incident.department, 'Maquinado'),
    'STATUS_CHANGE',
    'plant_incident',
    v_incident.id,
    jsonb_build_object(
      'status', 'Operativa',
      'affectedMachinesCount', 0
    ),
    jsonb_build_object(
      'title', v_incident.title,
      'status', 'Detenida por Planta',
      'affectedMachinesCount', v_affected_count,
      'affectedMachines', to_jsonb(v_affected_names),
      'protectedFaultMachinesCount', v_protected_count,
      'protectedFaultMachines', to_jsonb(v_protected_names)
    ),
    'Paro masivo automático por falla eléctrica / bajón de luz: '
      || v_affected_count || ' máquina(s) CNC detenida(s) ('
      || coalesce(array_to_string(v_affected_names, ', '), 'Ninguna') || ')'
      || case
           when v_protected_count > 0 then
             ' · ' || v_protected_count || ' equipo(s) con Tarjeta Roja mecánica protegidos sin cambios ('
             || array_to_string(v_protected_names, ', ') || ')'
           else ''
         end
  );

  return jsonb_build_object(
    'ok', true,
    'incident_id', v_incident.id,
    'incident_started_at', v_incident.started_at,
    'shutdown_at', v_now,
    'affected_count', v_affected_count,
    'affected_machines', to_jsonb(v_affected_names),
    'protected_count', v_protected_count,
    'protected_machines', to_jsonb(v_protected_names)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 7. RPC 2: RESOLVE POWER OUTAGE WITH SERVER DURATION RULES & 21 CFR PART 11 E-SIG
-- -----------------------------------------------------------------------------
create or replace function private_security.resolve_power_outage_incident(
  p_incident_id text,
  p_password text,
  p_resolution_notes text default null,
  p_warmup_decisions jsonb default '{}'::jsonb,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(
    nullif(trim(coalesce(p_session_token, '')), ''),
    private_security._get_request_session_token()
  );
  v_actor public.profiles%rowtype;
  v_sig_res jsonb;
  v_incident public.plant_incidents%rowtype;
  v_asset public.assets%rowtype;
  v_now timestamptz := now();
  v_started_at timestamptz;
  v_elapsed_seconds integer := 0;
  v_elapsed_minutes_exact numeric := 0;
  v_outage_minutes integer := 0;
  v_rule_applied text;
  v_default_choice text := lower(trim(coalesce(p_warmup_decisions ->> 'default', '')));
  v_overrides jsonb := coalesce(p_warmup_decisions -> 'overrides', '{}'::jsonb);
  v_machine_choice text;
  v_operational_names text[] := array[]::text[];
  v_warmup_names text[] := array[]::text[];
  v_operational_count integer := 0;
  v_warmup_count integer := 0;
  v_decision_summary text;
  v_sig_id text;
  v_log_id text;
  v_record_hash text;
  v_clean_notes text := nullif(left(trim(coalesce(p_resolution_notes, '')), 1000), '');
  v_resolved_label text;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada. Inicia sesión nuevamente.');
  end if;

  if v_actor.role not in ('super_admin', 'admin', 'supervisor') then
    return jsonb_build_object(
      'ok', false,
      'error', 'Solo Líderes (Supervisores) y Administradores pueden cerrar una falla eléctrica de planta.'
    );
  end if;

  if v_actor.role <> 'super_admin'
     and v_actor.department not in ('Maquinado', 'Calidad', 'Mantenimiento') then
    return jsonb_build_object(
      'ok', false,
      'error', 'Tu departamento no cuenta con permisos para resolver incidencias eléctricas de planta.'
    );
  end if;

  select * into v_incident
  from public.plant_incidents
  where id = trim(coalesce(p_incident_id, ''))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Incidencia eléctrica no encontrada.');
  end if;

  if v_incident.type <> 'apagon_luz' then
    return jsonb_build_object('ok', false, 'error', 'La incidencia seleccionada no es una falla eléctrica.');
  end if;

  if v_incident.status = 'Resuelto' then
    return jsonb_build_object('ok', false, 'error', 'Esta incidencia eléctrica ya fue cerrada anteriormente.');
  end if;

  -- Strictly evaluate real elapsed duration on server against `started_at`
  v_started_at := coalesce(v_incident.started_at, v_incident.created_at, v_now);
  v_elapsed_seconds := greatest(0, floor(extract(epoch from (v_now - v_started_at)))::integer);
  v_elapsed_minutes_exact := greatest(0, extract(epoch from (v_now - v_started_at)) / 60.0);
  v_outage_minutes := greatest(0, round(v_elapsed_minutes_exact)::integer);

  if v_elapsed_minutes_exact < 40 then
    v_rule_applied := 'under_40_no_warmup';
  elsif v_elapsed_minutes_exact <= 60 then
    v_rule_applied := '40_to_60_supervisor_decision';
    -- Validate that every affected machine has a valid supervisor decision ('operate' or 'warmup')
    for v_asset in
      select *
      from public.assets
      where active_plant_incident_id = v_incident.id
        and status = 'Detenida por Planta'
    loop
      v_machine_choice := lower(trim(coalesce(v_overrides ->> v_asset.id, v_default_choice, '')));
      if v_machine_choice not in ('operate', 'warmup') then
        return jsonb_build_object(
          'ok', false,
          'error', 'Duración entre 40 y 60 minutos: debes seleccionar si las máquinas pasan a Operación directa o a Warm-Up antes de firmar.'
        );
      end if;
    end loop;
  else
    v_rule_applied := 'over_60_mandatory_warmup';
  end if;

  -- Verify 21 CFR Part 11 Electronic Signature strictly on server (bcrypt + rate limit + lockout)
  v_sig_res := private_security.verify_electronic_signature(
    v_actor.employee_number,
    p_password,
    v_token
  );
  if coalesce((v_sig_res ->> 'ok')::boolean, false) = false then
    return jsonb_build_object(
      'ok', false,
      'error', coalesce(v_sig_res ->> 'error', 'Firma electrónica rechazada.')
    );
  end if;

  -- Process each affected machine currently in `Detenida por Planta` linked to this incident
  -- (Machines in `Con Falla` are strictly untouched)
  for v_asset in
    select *
    from public.assets
    where active_plant_incident_id = v_incident.id
      and status = 'Detenida por Planta'
    order by code
    for update
  loop
    if v_rule_applied = 'under_40_no_warmup' then
      -- Rule 1 (<40 min): Return directly to Operativa, no Warm-Up required
      update public.assets
      set
        status = 'Operativa',
        warmup_requirement = 'none',
        active_plant_incident_id = null,
        downtime_started_at = null,
        warmup_started_at = null,
        active_fault_description = null,
        updated_at = v_now
      where id = v_asset.id;

      update public.machine_power_downtime_logs
      set
        outage_resolved_at = v_now,
        warmup_requirement = 'none',
        warmup_decision_by_id = v_actor.employee_number,
        warmup_decision_by_name = v_actor.full_name,
        warmup_status = 'not_required',
        outage_minutes = v_outage_minutes,
        warmup_minutes = 0,
        total_downtime_minutes = v_outage_minutes,
        updated_at = v_now
      where plant_incident_id = v_incident.id
        and machine_id = v_asset.id;

      v_operational_count := v_operational_count + 1;
      v_operational_names := array_append(v_operational_names, v_asset.name);

    elsif v_rule_applied = '40_to_60_supervisor_decision' then
      v_machine_choice := lower(trim(coalesce(v_overrides ->> v_asset.id, v_default_choice)));

      if v_machine_choice = 'operate' then
        -- Option A: Operate directly without Warm-Up (bypassed by supervisor)
        update public.assets
        set
          status = 'Operativa',
          warmup_requirement = 'none',
          active_plant_incident_id = null,
          downtime_started_at = null,
          warmup_started_at = null,
          active_fault_description = null,
          updated_at = v_now
        where id = v_asset.id;

        update public.machine_power_downtime_logs
        set
          outage_resolved_at = v_now,
          warmup_requirement = 'none',
          warmup_decision_by_id = v_actor.employee_number,
          warmup_decision_by_name = v_actor.full_name,
          warmup_status = 'bypassed_by_supervisor',
          outage_minutes = v_outage_minutes,
          warmup_minutes = 0,
          total_downtime_minutes = v_outage_minutes,
          updated_at = v_now
        where plant_incident_id = v_incident.id
          and machine_id = v_asset.id;

        v_operational_count := v_operational_count + 1;
        v_operational_names := array_append(v_operational_names, v_asset.name);
      else
        -- Option B: Send to Warm-Up (supervisor requested). DO NOT reset downtime_started_at!
        update public.assets
        set
          status = 'En Warm-Up',
          warmup_requirement = 'supervisor_requested',
          warmup_started_at = v_now,
          active_fault_description = 'Warm-Up solicitado por supervisor tras falla eléctrica (40–60 min)',
          updated_at = v_now
        where id = v_asset.id;

        update public.machine_power_downtime_logs
        set
          outage_resolved_at = v_now,
          warmup_requirement = 'supervisor_requested',
          warmup_decision_by_id = v_actor.employee_number,
          warmup_decision_by_name = v_actor.full_name,
          warmup_status = 'pending',
          warmup_started_at = v_now,
          outage_minutes = v_outage_minutes,
          warmup_minutes = 0,
          total_downtime_minutes = v_outage_minutes,
          updated_at = v_now
        where plant_incident_id = v_incident.id
          and machine_id = v_asset.id;

        v_warmup_count := v_warmup_count + 1;
        v_warmup_names := array_append(v_warmup_names, v_asset.name);
      end if;

    else
      -- Rule 3 (>60 min): Mandatory Warm-Up enforced server-side. DO NOT reset downtime_started_at!
      update public.assets
      set
        status = 'En Warm-Up',
        warmup_requirement = 'mandatory',
        warmup_started_at = v_now,
        active_fault_description = 'Warm-Up obligatorio requerido tras falla eléctrica (>60 min)',
        updated_at = v_now
      where id = v_asset.id;

      update public.machine_power_downtime_logs
      set
        outage_resolved_at = v_now,
        warmup_requirement = 'mandatory',
        warmup_decision_by_id = v_actor.employee_number,
        warmup_decision_by_name = v_actor.full_name,
        warmup_status = 'pending',
        warmup_started_at = v_now,
        outage_minutes = v_outage_minutes,
        warmup_minutes = 0,
        total_downtime_minutes = v_outage_minutes,
        updated_at = v_now
      where plant_incident_id = v_incident.id
        and machine_id = v_asset.id;

      v_warmup_count := v_warmup_count + 1;
      v_warmup_names := array_append(v_warmup_names, v_asset.name);
    end if;
  end loop;

  -- Build clean Spanish summary of decision
  if v_rule_applied = 'under_40_no_warmup' then
    v_decision_summary := 'Sin Warm-Up requerido (<40 min) · ' || v_operational_count || ' máquina(s) a Operativa';
  elsif v_rule_applied = 'over_60_mandatory_warmup' then
    v_decision_summary := 'Warm-Up obligatorio (>60 min) · ' || v_warmup_count || ' máquina(s) en Warm-Up';
  else
    if v_warmup_count > 0 and v_operational_count > 0 then
      v_decision_summary := 'Decisión mixta (40–60 min): ' || v_warmup_count || ' a Warm-Up (' || array_to_string(v_warmup_names, ', ') || ') y ' || v_operational_count || ' a Operación directa (' || array_to_string(v_operational_names, ', ') || ')';
    elsif v_warmup_count > 0 then
      v_decision_summary := 'Warm-Up solicitado por supervisor (40–60 min) · ' || v_warmup_count || ' máquina(s) en Warm-Up';
    else
      v_decision_summary := 'Arranque directo sin Warm-Up autorizado por supervisor (40–60 min) · ' || v_operational_count || ' máquina(s) a Operativa';
    end if;
  end if;

  -- Close the plant incident with server timestamps
  v_resolved_label := 'Hoy ' || to_char(v_now at time zone 'America/Mexico_City', 'HH24:MI');
  update public.plant_incidents
  set
    status = 'Resuelto',
    resolved_at = v_now,
    resolved_at_label = v_resolved_label,
    resolved_by = v_actor.full_name || ' (#' || v_actor.employee_number || ')',
    resolution_notes = coalesce(v_clean_notes, resolution_notes),
    duration_seconds = v_elapsed_seconds,
    duration_minutes = greatest(1, v_outage_minutes)
  where id = v_incident.id;

  -- Record immutable 21 CFR Part 11 Electronic Signature
  v_sig_id := 'SIG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 9));
  v_record_hash := encode(
    extensions.digest(
      convert_to(
        v_sig_id || ':' || v_incident.id || ':' || v_actor.employee_number || ':' || v_now::text || ':' || v_decision_summary,
        'utf8'
      ),
      'sha256'
    ),
    'hex'
  );

  insert into public.electronic_signatures (
    id,
    signed_at,
    signer_employee_number,
    signer_name,
    signer_role,
    department,
    meaning,
    entity_type,
    entity_id,
    verification_method,
    record_hash
  ) values (
    v_sig_id,
    v_now,
    v_actor.employee_number,
    v_actor.full_name,
    v_actor.role,
    coalesce(v_incident.department, 'Maquinado'),
    left('Cierre de falla eléctrica ' || v_incident.id || ' (' || private_security._format_minutes_es(v_outage_minutes) || ') — ' || v_decision_summary, 500),
    'plant_incident',
    v_incident.id,
    'bcrypt_password',
    v_record_hash
  );

  -- Record immutable ISO audit log entry
  v_log_id := 'LOG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 9));
  insert into public.audit_logs (
    id,
    server_timestamp,
    actor_id,
    actor_name,
    actor_role,
    department,
    action_type,
    entity_type,
    entity_id,
    old_value,
    new_value,
    reason
  ) values (
    v_log_id,
    v_now,
    v_actor.employee_number,
    v_actor.full_name,
    v_actor.role,
    coalesce(v_incident.department, 'Maquinado'),
    'STATUS_CHANGE',
    'plant_incident',
    v_incident.id,
    jsonb_build_object(
      'title', v_incident.title,
      'status', v_incident.status
    ),
    jsonb_build_object(
      'title', v_incident.title,
      'status', 'Resuelto',
      'resolvedBy', v_actor.full_name || ' (#' || v_actor.employee_number || ')',
      'outageMinutes', v_outage_minutes,
      'warmupDecision', v_decision_summary,
      'operationalMachinesCount', v_operational_count,
      'warmupMachinesCount', v_warmup_count,
      'electronicSignatureId', v_sig_id
    ),
    left(
      'Cierre firmado de falla eléctrica (' || private_security._format_minutes_es(v_outage_minutes) || '): '
        || v_decision_summary
        || case when v_clean_notes is not null then ' · Nota: ' || v_clean_notes else '' end,
      1000
    )
  );

  return jsonb_build_object(
    'ok', true,
    'incident_id', v_incident.id,
    'resolved_at', v_now,
    'duration_seconds', v_elapsed_seconds,
    'outage_minutes', v_outage_minutes,
    'rule_applied', v_rule_applied,
    'decision_summary', v_decision_summary,
    'operational_count', v_operational_count,
    'warmup_count', v_warmup_count,
    'signature_id', v_sig_id
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 8. RPC 3: OPERATOR COMPLETES MACHINE WARM-UP -> RETURNS TO OPERATIVA
-- -----------------------------------------------------------------------------
create or replace function private_security.complete_machine_warmup(
  p_machine_id text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(
    nullif(trim(coalesce(p_session_token, '')), ''),
    private_security._get_request_session_token()
  );
  v_actor public.profiles%rowtype;
  v_asset public.assets%rowtype;
  v_log public.machine_power_downtime_logs%rowtype;
  v_has_log boolean := false;
  v_now timestamptz := now();
  v_outage_start timestamptz;
  v_warmup_start timestamptz;
  v_outage_mins integer := 0;
  v_warmup_mins integer := 0;
  v_total_mins integer := 0;
  v_prev_warmup_req text;
  v_duration_human text;
  v_audit_id text;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada. Inicia sesión nuevamente.');
  end if;

  select * into v_asset
  from public.assets
  where id = trim(coalesce(p_machine_id, ''))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Máquina no encontrada.');
  end if;

  -- Enforce department isolation (super_admin and Mantenimiento can operate across departments)
  if v_actor.role <> 'super_admin'
     and v_actor.department <> 'Mantenimiento'
     and v_actor.department <> coalesce(v_asset.department, 'Maquinado') then
    return jsonb_build_object('ok', false, 'error', 'No tienes acceso a máquinas de otro departamento.');
  end if;

  if v_asset.status <> 'En Warm-Up' then
    return jsonb_build_object('ok', false, 'error', 'Esta máquina no se encuentra en estado En Warm-Up.');
  end if;

  v_prev_warmup_req := coalesce(v_asset.warmup_requirement, 'mandatory');

  -- Locate the pending power downtime log for this machine
  if v_asset.active_plant_incident_id is not null then
    select * into v_log
    from public.machine_power_downtime_logs
    where machine_id = v_asset.id
      and plant_incident_id = v_asset.active_plant_incident_id
    order by outage_started_at desc
    limit 1
    for update;
    v_has_log := found;
  end if;

  if not v_has_log then
    select * into v_log
    from public.machine_power_downtime_logs
    where machine_id = v_asset.id
      and warmup_status = 'pending'
    order by outage_started_at desc
    limit 1
    for update;
    v_has_log := found;
  end if;

  v_outage_start := coalesce(
    case when v_has_log then v_log.outage_started_at else null end,
    v_asset.downtime_started_at,
    v_now
  );
  v_warmup_start := coalesce(
    case when v_has_log then coalesce(v_log.warmup_started_at, v_log.outage_resolved_at) else null end,
    v_asset.warmup_started_at,
    v_now
  );

  v_outage_mins := coalesce(
    case when v_has_log and v_log.outage_minutes > 0 then v_log.outage_minutes else null end,
    greatest(0, round(extract(epoch from (v_warmup_start - v_outage_start)) / 60.0)::integer)
  );
  v_warmup_mins := greatest(0, round(extract(epoch from (v_now - v_warmup_start)) / 60.0)::integer);
  v_total_mins := greatest(
    v_outage_mins + v_warmup_mins,
    round(extract(epoch from (v_now - v_outage_start)) / 60.0)::integer
  );

  -- Release machine back to Operativa and clear all power/warm-up fields
  update public.assets
  set
    status = 'Operativa',
    warmup_requirement = 'none',
    active_plant_incident_id = null,
    downtime_started_at = null,
    warmup_started_at = null,
    active_fault_description = null,
    updated_at = v_now
  where id = v_asset.id;

  -- Close power downtime traceability log with exact server minutes
  if v_has_log then
    update public.machine_power_downtime_logs
    set
      warmup_status = 'completed',
      warmup_completed_at = v_now,
      completed_by_id = v_actor.employee_number,
      completed_by_name = v_actor.full_name,
      outage_minutes = v_outage_mins,
      warmup_minutes = v_warmup_mins,
      total_downtime_minutes = v_total_mins,
      updated_at = v_now
    where id = v_log.id;
  end if;

  v_duration_human := private_security._format_minutes_es(v_total_mins);

  -- Immutable audit log entry in clean Spanish
  v_audit_id := 'LOG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 9));
  insert into public.audit_logs (
    id,
    server_timestamp,
    actor_id,
    actor_name,
    actor_role,
    department,
    action_type,
    entity_type,
    entity_id,
    old_value,
    new_value,
    reason
  ) values (
    v_audit_id,
    v_now,
    v_actor.employee_number,
    v_actor.full_name,
    v_actor.role,
    coalesce(v_asset.department, 'Maquinado'),
    'STATUS_CHANGE',
    'machine',
    v_asset.id,
    jsonb_build_object(
      'name', v_asset.name,
      'code', v_asset.code,
      'status', 'En Warm-Up',
      'warmupRequirement', v_prev_warmup_req
    ),
    jsonb_build_object(
      'name', v_asset.name,
      'code', v_asset.code,
      'status', 'Operativa',
      'warmupStatus', 'completed',
      'outageMinutes', v_outage_mins,
      'warmupMinutes', v_warmup_mins,
      'totalDowntimeMinutes', v_total_mins,
      'completedBy', v_actor.full_name || ' (#' || v_actor.employee_number || ')'
    ),
    'Warm-Up completado en ' || v_asset.name || ' — Máquina en Operativa (Tiempo muerto total: ' || v_duration_human || ')'
  );

  return jsonb_build_object(
    'ok', true,
    'machine_id', v_asset.id,
    'machine_name', v_asset.name,
    'completed_at', v_now,
    'outage_minutes', v_outage_mins,
    'warmup_minutes', v_warmup_mins,
    'total_downtime_minutes', v_total_mins,
    'total_downtime_label', v_duration_human
  );
end;
$$;

grant execute on function private_security.activate_power_outage_shutdown(text, text) to anon, authenticated;
grant execute on function private_security.resolve_power_outage_incident(text, text, text, jsonb, text) to anon, authenticated;
grant execute on function private_security.complete_machine_warmup(text, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 9. THIN SECURITY INVOKER PUBLIC API FAÇADES (0 SUPABASE ADVISOR WARNINGS)
-- -----------------------------------------------------------------------------
create or replace function public.activate_power_outage_shutdown(
  p_incident_id text,
  p_session_token text default null
)
returns jsonb
language sql
security invoker
set search_path = public, pg_temp
as $$
  select private_security.activate_power_outage_shutdown(p_incident_id, p_session_token);
$$;

create or replace function public.resolve_power_outage_incident(
  p_incident_id text,
  p_password text,
  p_resolution_notes text default null,
  p_warmup_decisions jsonb default '{}'::jsonb,
  p_session_token text default null
)
returns jsonb
language sql
security invoker
set search_path = public, pg_temp
as $$
  select private_security.resolve_power_outage_incident(
    p_incident_id,
    p_password,
    p_resolution_notes,
    p_warmup_decisions,
    p_session_token
  );
$$;

create or replace function public.complete_machine_warmup(
  p_machine_id text,
  p_session_token text default null
)
returns jsonb
language sql
security invoker
set search_path = public, pg_temp
as $$
  select private_security.complete_machine_warmup(p_machine_id, p_session_token);
$$;

grant execute on function public.activate_power_outage_shutdown(text, text) to anon, authenticated;
grant execute on function public.resolve_power_outage_incident(text, text, text, jsonb, text) to anon, authenticated;
grant execute on function public.complete_machine_warmup(text, text) to anon, authenticated;
