-- =============================================================================
-- SCHIVO 360 — TABLERO DE GESTIÓN DIARIA SQDCP (ISO 9001 / ISO 13485 / ZERO TRUST)
-- Controls:
--   1. Creates `public.sqdcp_logs` with strict CHECK constraints & UNIQUE (machine_id, work_date, shift)
--   2. Server-authoritative BEFORE INSERT OR UPDATE trigger validating scrap <= pieces
--      and calculating `fpy_quality_pct` strictly on the server
--   3. Strict Zero Trust RLS by session, role, department & operator ownership (ZERO USING (true))
--   4. Extends `public.audit_logs` entity_type CHECK to allow `'sqdcp_log'`
--   5. Hardened RPC `private_security.upsert_sqdcp_log` + thin SECURITY INVOKER façade
--      `public.upsert_sqdcp_log` with atomic immutable audit trail & rate limiting
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND `public.audit_logs` ENTITY TYPE CONSTRAINT FOR `sqdcp_log`
-- -----------------------------------------------------------------------------
alter table public.audit_logs drop constraint if exists audit_logs_entity_type_check;
alter table public.audit_logs
  add constraint audit_logs_entity_type_check
  check (
    entity_type in (
      'user',
      'machine',
      'tpm_template',
      'ticket',
      'plant_incident',
      'archive',
      'electronic_signature',
      'sqdcp_log'
    )
  );

-- -----------------------------------------------------------------------------
-- 2. CREATE `public.sqdcp_logs` TABLE
-- -----------------------------------------------------------------------------
create table if not exists public.sqdcp_logs (
  id uuid primary key default gen_random_uuid(),
  machine_id text not null references public.assets(id) on delete restrict,
  department text not null default 'Maquinado'
    check (length(trim(department)) between 1 and 40),
  work_date date not null,
  shift text not null check (shift in ('Día', 'Noche')),
  operator_id uuid not null references public.profiles(id) on delete restrict,
  employee_number text not null
    check (length(trim(employee_number)) between 1 and 32),
  safety_incidents integer not null default 0
    check (safety_incidents >= 0 and safety_incidents <= 999),
  pallet1_pieces integer not null default 0
    check (pallet1_pieces >= 0 and pallet1_pieces <= 100000),
  pallet2_pieces integer null
    check (pallet2_pieces is null or (pallet2_pieces >= 0 and pallet2_pieces <= 100000)),
  pallet1_scrap integer not null default 0
    check (pallet1_scrap >= 0 and pallet1_scrap <= pallet1_pieces),
  pallet2_scrap integer null
    check (
      pallet2_scrap is null
      or (pallet2_pieces is not null and pallet2_scrap >= 0 and pallet2_scrap <= pallet2_pieces)
    ),
  fpy_quality_pct numeric(5,2) null
    check (fpy_quality_pct is null or (fpy_quality_pct >= 0 and fpy_quality_pct <= 100)),
  pallet1_downtime_minutes integer not null default 0
    check (pallet1_downtime_minutes >= 0 and pallet1_downtime_minutes <= 1440),
  pallet2_downtime_minutes integer null
    check (
      pallet2_downtime_minutes is null
      or (pallet2_downtime_minutes >= 0 and pallet2_downtime_minutes <= 1440)
    ),
  attendance boolean not null default true,
  notes_actions text null
    check (notes_actions is null or length(notes_actions) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_sqdcp_logs_machine_date_shift unique (machine_id, work_date, shift)
);

create index if not exists idx_sqdcp_logs_machine_date
  on public.sqdcp_logs (machine_id, work_date desc, shift);

create index if not exists idx_sqdcp_logs_department_date
  on public.sqdcp_logs (department, work_date desc);

create index if not exists idx_sqdcp_logs_operator_date
  on public.sqdcp_logs (operator_id, work_date desc);

-- -----------------------------------------------------------------------------
-- 3. SERVER-AUTHORITATIVE TRIGGER: VALIDATE & COMPUTE `fpy_quality_pct`
-- -----------------------------------------------------------------------------
create or replace function public.compute_sqdcp_log_fields()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_asset_dept text;
  v_total_pieces integer;
  v_total_scrap integer;
  v_clean_emp text;
begin
  -- Resolve department authoritatively from public.assets
  select coalesce(nullif(trim(a.department), ''), 'Maquinado')
  into v_asset_dept
  from public.assets a
  where a.id = new.machine_id
  limit 1;

  if v_asset_dept is not null then
    new.department := v_asset_dept;
  else
    new.department := coalesce(nullif(trim(new.department), ''), 'Maquinado');
  end if;

  -- Normalize employee_number with leading '#'
  v_clean_emp := regexp_replace(trim(coalesce(new.employee_number, '')), '^#+', '');
  if v_clean_emp = '' then
    raise exception 'El número de empleado es obligatorio en SQDCP.' using errcode = '22023';
  end if;
  new.employee_number := '#' || v_clean_emp;

  -- Sanitize free-text notes (strip dangerous control chars, preserve newlines/tabs)
  if new.notes_actions is not null then
    new.notes_actions := nullif(
      left(
        trim(regexp_replace(new.notes_actions, E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g')),
        2000
      ),
      ''
    );
  end if;

  -- Validate non-negative bounds & scrap <= pieces
  new.safety_incidents := coalesce(new.safety_incidents, 0);
  new.pallet1_pieces := coalesce(new.pallet1_pieces, 0);
  new.pallet1_scrap := coalesce(new.pallet1_scrap, 0);
  new.pallet1_downtime_minutes := coalesce(new.pallet1_downtime_minutes, 0);
  new.attendance := coalesce(new.attendance, true);

  if new.pallet1_scrap > new.pallet1_pieces then
    raise exception 'El SCRAP de Pallet 1 (%) no puede exceder las piezas maquinadas (%).',
      new.pallet1_scrap, new.pallet1_pieces
      using errcode = '22023';
  end if;

  if new.pallet2_pieces is null then
    if new.pallet2_scrap is not null and new.pallet2_scrap > 0 then
      raise exception 'No se puede registrar SCRAP de Pallet 2 sin piezas en Pallet 2.'
        using errcode = '22023';
    end if;
    new.pallet2_scrap := null;
  else
    new.pallet2_scrap := coalesce(new.pallet2_scrap, 0);
    if new.pallet2_scrap > new.pallet2_pieces then
      raise exception 'El SCRAP de Pallet 2 (%) no puede exceder las piezas maquinadas (%).',
        new.pallet2_scrap, new.pallet2_pieces
        using errcode = '22023';
    end if;
  end if;

  -- Server-authoritative FPY calculation:
  -- total_piezas = pallet1_pieces + COALESCE(pallet2_pieces, 0)
  -- total_scrap  = pallet1_scrap  + COALESCE(pallet2_scrap, 0)
  -- If total_piezas > 0: ROUND(((total_piezas - total_scrap) / total_piezas) * 100, 1)
  -- Else: NULL (shown as '-' in UI and reports)
  v_total_pieces := new.pallet1_pieces + coalesce(new.pallet2_pieces, 0);
  v_total_scrap := new.pallet1_scrap + coalesce(new.pallet2_scrap, 0);

  if v_total_pieces > 0 then
    new.fpy_quality_pct := round(
      ((v_total_pieces - v_total_scrap)::numeric / v_total_pieces::numeric) * 100.0,
      1
    );
  else
    new.fpy_quality_pct := null;
  end if;

  -- Server timestamps
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.updated_at := now();
  else
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_sqdcp_logs_compute on public.sqdcp_logs;
create trigger trg_sqdcp_logs_compute
  before insert or update on public.sqdcp_logs
  for each row
  execute function public.compute_sqdcp_log_fields();

-- -----------------------------------------------------------------------------
-- 4. STRICT ZERO TRUST ROW LEVEL SECURITY ON `public.sqdcp_logs`
-- -----------------------------------------------------------------------------
alter table public.sqdcp_logs enable row level security;

drop policy if exists sqdcp_logs_select_scoped on public.sqdcp_logs;
create policy sqdcp_logs_select_scoped
  on public.sqdcp_logs
  for select
  to anon, authenticated
  using (
    private_security._actor_can_access_department(department)
    and (
      private_security._actor_is_supervisor()
      or private_security._actor_matches_employee(employee_number)
    )
  );

drop policy if exists sqdcp_logs_insert_scoped on public.sqdcp_logs;
create policy sqdcp_logs_insert_scoped
  on public.sqdcp_logs
  for insert
  to anon, authenticated
  with check (
    private_security._actor_can_access_department(department)
    and (
      private_security._actor_is_supervisor()
      or private_security._actor_matches_employee(employee_number)
    )
  );

drop policy if exists sqdcp_logs_update_scoped on public.sqdcp_logs;
create policy sqdcp_logs_update_scoped
  on public.sqdcp_logs
  for update
  to anon, authenticated
  using (
    private_security._actor_can_access_department(department)
    and (
      private_security._actor_is_supervisor()
      or (
        private_security._actor_matches_employee(employee_number)
        and work_date >= ((now() at time zone 'America/Mexico_City')::date - 1)
      )
    )
  )
  with check (
    private_security._actor_can_access_department(department)
    and (
      private_security._actor_is_supervisor()
      or (
        private_security._actor_matches_employee(employee_number)
        and work_date >= ((now() at time zone 'America/Mexico_City')::date - 1)
      )
    )
  );

-- Note: No DELETE policy is granted (ISO 9001 / ISO 13485 zero physical deletion).

-- Add `public.sqdcp_logs` to supabase_realtime publication if not already present
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'sqdcp_logs'
     ) then
    alter publication supabase_realtime add table public.sqdcp_logs;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 5. HARDENED SERVER RPC: `private_security.upsert_sqdcp_log`
--    Validates session, role, department, scrap <= pieces, computes FPY on server,
--    enforces UNIQUE (machine_id, work_date, shift), and writes immutable audit_logs
-- -----------------------------------------------------------------------------
create or replace function private_security.upsert_sqdcp_log(
  p_machine_id text,
  p_work_date date,
  p_shift text,
  p_safety_incidents integer default 0,
  p_pallet1_pieces integer default 0,
  p_pallet2_pieces integer default null,
  p_pallet1_scrap integer default 0,
  p_pallet2_scrap integer default null,
  p_pallet1_downtime_minutes integer default 0,
  p_pallet2_downtime_minutes integer default null,
  p_attendance boolean default true,
  p_notes_actions text default null,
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
  v_existing public.sqdcp_logs%rowtype;
  v_saved public.sqdcp_logs%rowtype;
  v_is_update boolean := false;
  v_is_supervisor boolean := false;
  v_now timestamptz := now();
  v_mx_today date := (now() at time zone 'America/Mexico_City')::date;
  v_clean_shift text := trim(coalesce(p_shift, ''));
  v_clean_notes text := nullif(
    left(
      trim(regexp_replace(coalesce(p_notes_actions, ''), E'[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]', '', 'g')),
      2000
    ),
    ''
  );
  v_p1_pieces integer := coalesce(p_pallet1_pieces, 0);
  v_p2_pieces integer := p_pallet2_pieces;
  v_p1_scrap integer := coalesce(p_pallet1_scrap, 0);
  v_p2_scrap integer := case when p_pallet2_pieces is null then null else coalesce(p_pallet2_scrap, 0) end;
  v_p1_dt integer := coalesce(p_pallet1_downtime_minutes, 0);
  v_p2_dt integer := case when p_pallet2_pieces is null and p_pallet2_downtime_minutes is null then null else p_pallet2_downtime_minutes end;
  v_safety integer := coalesce(p_safety_incidents, 0);
  v_attendance boolean := coalesce(p_attendance, true);
  v_total_pieces integer;
  v_total_scrap integer;
  v_fpy_label text;
  v_emp_tag text;
  v_audit_id text;
  v_old_json jsonb := null;
  v_new_json jsonb;
  v_reason text;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada. Inicia sesión nuevamente.');
  end if;

  if not private_security._check_rate_limit('upsert_sqdcp_log', v_actor.employee_number, 60, 300) then
    return jsonb_build_object('ok', false, 'error', 'Límite de envíos SQDCP excedido. Espera unos minutos.');
  end if;

  if v_clean_shift not in ('Día', 'Noche') then
    return jsonb_build_object('ok', false, 'error', 'Turno inválido. Debe ser Día o Noche.');
  end if;

  if p_work_date is null or p_work_date < date '2020-01-01' or p_work_date > (v_mx_today + 2) then
    return jsonb_build_object('ok', false, 'error', 'Fecha operativa fuera de rango permitido.');
  end if;

  if v_safety < 0 or v_safety > 999 then
    return jsonb_build_object('ok', false, 'error', 'El conteo de incidentes de seguridad debe estar entre 0 y 999.');
  end if;

  if v_p1_pieces < 0 or v_p1_pieces > 100000 then
    return jsonb_build_object('ok', false, 'error', 'Las piezas de Pallet 1 deben estar entre 0 y 100,000.');
  end if;

  if v_p1_scrap < 0 or v_p1_scrap > v_p1_pieces then
    return jsonb_build_object('ok', false, 'error', 'El SCRAP de Pallet 1 no puede exceder las piezas maquinadas en Pallet 1.');
  end if;

  if v_p2_pieces is not null then
    if v_p2_pieces < 0 or v_p2_pieces > 100000 then
      return jsonb_build_object('ok', false, 'error', 'Las piezas de Pallet 2 deben estar entre 0 y 100,000.');
    end if;
    if v_p2_scrap is not null and (v_p2_scrap < 0 or v_p2_scrap > v_p2_pieces) then
      return jsonb_build_object('ok', false, 'error', 'El SCRAP de Pallet 2 no puede exceder las piezas maquinadas en Pallet 2.');
    end if;
  elsif p_pallet2_scrap is not null and p_pallet2_scrap > 0 then
    return jsonb_build_object('ok', false, 'error', 'No se puede registrar SCRAP en Pallet 2 sin piezas en Pallet 2.');
  end if;

  if v_p1_dt < 0 or v_p1_dt > 1440 then
    return jsonb_build_object('ok', false, 'error', 'El Tiempo Muerto de Pallet 1 debe estar entre 0 y 1,440 minutos.');
  end if;

  if v_p2_dt is not null and (v_p2_dt < 0 or v_p2_dt > 1440) then
    return jsonb_build_object('ok', false, 'error', 'El Tiempo Muerto de Pallet 2 debe estar entre 0 y 1,440 minutos.');
  end if;

  select * into v_asset
  from public.assets
  where id = trim(coalesce(p_machine_id, ''))
    and coalesce(is_active, true) = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Máquina no encontrada o inactiva.');
  end if;

  v_is_supervisor := (v_actor.role in ('super_admin', 'admin', 'supervisor'));

  if v_actor.role <> 'super_admin'
     and v_actor.department <> 'Mantenimiento'
     and v_actor.department <> coalesce(v_asset.department, 'Maquinado') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permiso para registrar SQDCP en otro departamento.');
  end if;

  v_emp_tag := '#' || regexp_replace(trim(v_actor.employee_number), '^#+', '');

  -- Check if a record already exists for (machine_id, work_date, shift)
  select * into v_existing
  from public.sqdcp_logs
  where machine_id = v_asset.id
    and work_date = p_work_date
    and shift = v_clean_shift
  for update;

  v_is_update := found;

  if v_is_update then
    if not v_is_supervisor then
      if regexp_replace(trim(v_existing.employee_number), '^#+', '') <> v_actor.employee_number then
        return jsonb_build_object(
          'ok', false,
          'error', 'Este turno ya fue capturado por otro empleado (' || v_existing.employee_number || '). Solicita apoyo a tu supervisor para ajustarlo.'
        );
      end if;
      if p_work_date < (v_mx_today - 1) then
        return jsonb_build_object(
          'ok', false,
          'error', 'Solo puedes ajustar registros SQDCP de tu turno actual. Contacta a tu supervisor para fechas anteriores.'
        );
      end if;
    end if;

    v_old_json := jsonb_build_object(
      'assetName', v_asset.name,
      'workDate', v_existing.work_date::text,
      'shift', 'Turno ' || v_existing.shift,
      'employeeNumber', v_existing.employee_number,
      'safetyIncidents', v_existing.safety_incidents,
      'pallet1Pieces', v_existing.pallet1_pieces,
      'pallet2Pieces', v_existing.pallet2_pieces,
      'pallet1Scrap', v_existing.pallet1_scrap,
      'pallet2Scrap', v_existing.pallet2_scrap,
      'fpyQualityPct', v_existing.fpy_quality_pct,
      'pallet1DowntimeMinutes', v_existing.pallet1_downtime_minutes,
      'pallet2DowntimeMinutes', v_existing.pallet2_downtime_minutes,
      'attendance', v_existing.attendance,
      'notesActions', v_existing.notes_actions
    );

    update public.sqdcp_logs
    set
      department = coalesce(v_asset.department, 'Maquinado'),
      operator_id = case when v_is_supervisor then v_existing.operator_id else v_actor.id end,
      employee_number = case when v_is_supervisor then v_existing.employee_number else v_emp_tag end,
      safety_incidents = v_safety,
      pallet1_pieces = v_p1_pieces,
      pallet2_pieces = v_p2_pieces,
      pallet1_scrap = v_p1_scrap,
      pallet2_scrap = v_p2_scrap,
      pallet1_downtime_minutes = v_p1_dt,
      pallet2_downtime_minutes = v_p2_dt,
      attendance = v_attendance,
      notes_actions = v_clean_notes,
      updated_at = v_now
    where id = v_existing.id
    returning * into v_saved;
  else
    if not v_is_supervisor and p_work_date < (v_mx_today - 1) then
      return jsonb_build_object(
        'ok', false,
        'error', 'Solo los supervisores pueden capturar registros SQDCP de fechas pasadas.'
      );
    end if;

    insert into public.sqdcp_logs (
      machine_id,
      department,
      work_date,
      shift,
      operator_id,
      employee_number,
      safety_incidents,
      pallet1_pieces,
      pallet2_pieces,
      pallet1_scrap,
      pallet2_scrap,
      pallet1_downtime_minutes,
      pallet2_downtime_minutes,
      attendance,
      notes_actions
    ) values (
      v_asset.id,
      coalesce(v_asset.department, 'Maquinado'),
      p_work_date,
      v_clean_shift,
      v_actor.id,
      v_emp_tag,
      v_safety,
      v_p1_pieces,
      v_p2_pieces,
      v_p1_scrap,
      v_p2_scrap,
      v_p1_dt,
      v_p2_dt,
      v_attendance,
      v_clean_notes
    )
    returning * into v_saved;
  end if;

  v_total_pieces := v_saved.pallet1_pieces + coalesce(v_saved.pallet2_pieces, 0);
  v_total_scrap := v_saved.pallet1_scrap + coalesce(v_saved.pallet2_scrap, 0);
  v_fpy_label := case
    when v_saved.fpy_quality_pct is null then '-'
    else trim(to_char(v_saved.fpy_quality_pct, 'FM990.0')) || '%'
  end;

  v_new_json := jsonb_build_object(
    'assetName', v_asset.name,
    'workDate', v_saved.work_date::text,
    'shift', 'Turno ' || v_saved.shift,
    'employeeNumber', v_saved.employee_number,
    'safetyIncidents', v_saved.safety_incidents,
    'pallet1Pieces', v_saved.pallet1_pieces,
    'pallet2Pieces', v_saved.pallet2_pieces,
    'pallet1Scrap', v_saved.pallet1_scrap,
    'pallet2Scrap', v_saved.pallet2_scrap,
    'fpyQualityPct', v_saved.fpy_quality_pct,
    'pallet1DowntimeMinutes', v_saved.pallet1_downtime_minutes,
    'pallet2DowntimeMinutes', v_saved.pallet2_downtime_minutes,
    'attendance', v_saved.attendance,
    'notesActions', v_saved.notes_actions
  );

  v_reason := left(
    case when v_is_update then 'Registro SQDCP actualizado — ' else 'Registro SQDCP guardado — ' end
      || v_asset.name || ' (Turno ' || v_saved.shift || ', ' || v_saved.work_date::text || '): '
      || v_total_pieces || ' pzs, ' || v_total_scrap || ' scrap, FPY ' || v_fpy_label,
    1000
  );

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
    case when v_is_update then 'UPDATE' else 'CREATE' end,
    'sqdcp_log',
    v_saved.id::text,
    v_old_json,
    v_new_json,
    v_reason
  );

  return jsonb_build_object(
    'ok', true,
    'action', case when v_is_update then 'UPDATE' else 'CREATE' end,
    'audit_log_id', v_audit_id,
    'log', jsonb_build_object(
      'id', v_saved.id,
      'machine_id', v_saved.machine_id,
      'department', v_saved.department,
      'work_date', v_saved.work_date,
      'shift', v_saved.shift,
      'operator_id', v_saved.operator_id,
      'employee_number', v_saved.employee_number,
      'safety_incidents', v_saved.safety_incidents,
      'pallet1_pieces', v_saved.pallet1_pieces,
      'pallet2_pieces', v_saved.pallet2_pieces,
      'pallet1_scrap', v_saved.pallet1_scrap,
      'pallet2_scrap', v_saved.pallet2_scrap,
      'fpy_quality_pct', v_saved.fpy_quality_pct,
      'pallet1_downtime_minutes', v_saved.pallet1_downtime_minutes,
      'pallet2_downtime_minutes', v_saved.pallet2_downtime_minutes,
      'attendance', v_saved.attendance,
      'notes_actions', v_saved.notes_actions,
      'created_at', v_saved.created_at,
      'updated_at', v_saved.updated_at
    )
  );
end;
$$;

grant execute on function private_security.upsert_sqdcp_log(
  text, date, text, integer, integer, integer, integer, integer, integer, integer, boolean, text, text
) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. THIN SECURITY INVOKER PUBLIC API FAÇADE (0 SUPABASE ADVISOR WARNINGS)
-- -----------------------------------------------------------------------------
create or replace function public.upsert_sqdcp_log(
  p_machine_id text,
  p_work_date date,
  p_shift text,
  p_safety_incidents integer default 0,
  p_pallet1_pieces integer default 0,
  p_pallet2_pieces integer default null,
  p_pallet1_scrap integer default 0,
  p_pallet2_scrap integer default null,
  p_pallet1_downtime_minutes integer default 0,
  p_pallet2_downtime_minutes integer default null,
  p_attendance boolean default true,
  p_notes_actions text default null,
  p_session_token text default null
)
returns jsonb
language sql
security invoker
set search_path = public, pg_temp
as $$
  select private_security.upsert_sqdcp_log(
    p_machine_id,
    p_work_date,
    p_shift,
    p_safety_incidents,
    p_pallet1_pieces,
    p_pallet2_pieces,
    p_pallet1_scrap,
    p_pallet2_scrap,
    p_pallet1_downtime_minutes,
    p_pallet2_downtime_minutes,
    p_attendance,
    p_notes_actions,
    p_session_token
  );
$$;

grant execute on function public.upsert_sqdcp_log(
  text, date, text, integer, integer, integer, integer, integer, integer, integer, boolean, text, text
) to anon, authenticated;
