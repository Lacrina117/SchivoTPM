-- GembaFlow TPM — Esquema SQL de referencia para Supabase
-- Ejecuta este script en el SQL Editor de tu proyecto Supabase cuando conectes .env

create table if not exists public.tpm_templates (
  id text primary key,
  name text not null,
  description text,
  department text not null default 'Maquinado',
  category text not null default 'TPM',
  estimated_minutes integer default 5,
  frequency text default 'Cada Turno',
  applicable_areas jsonb default '[]'::jsonb,
  document_code text not null default 'FOR-TPM-01',
  version integer not null default 1,
  updated_reason text,
  is_active boolean not null default true,
  deleted_at timestamptz,
  deleted_by text,
  deletion_reason text,
  created_by text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.tpm_template_items (
  id text primary key,
  template_id text not null references public.tpm_templates(id) on delete cascade,
  order_index integer not null default 1,
  title text not null,
  description text not null default '',
  question text,
  category_tag text not null default 'TPM',
  critical_safety boolean not null default false,
  reference_image_url text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.assets (
  id text primary key,
  code text unique not null,
  name text not null,
  model text not null,
  area text not null,
  department text not null default 'Maquinado',
  status text not null default 'Operativa',
  last_audit_at text,
  last_compliance integer default 100,
  template_id text references public.tpm_templates(id) on delete set null,
  default_template_id text,
  operator text,
  active_fault_description text,
  downtime_started_at timestamptz,
  updated_at timestamptz default now()
);

-- Migración idempotente para instalaciones existentes (assets y/o machines)
alter table if exists public.assets
  add column if not exists template_id text references public.tpm_templates(id) on delete set null,
  add column if not exists active_fault_description text,
  add column if not exists downtime_started_at timestamptz;

alter table if exists public.machines
  add column if not exists template_id text references public.tpm_templates(id) on delete set null,
  add column if not exists active_fault_description text,
  add column if not exists downtime_started_at timestamptz;

create or replace function public.sync_asset_downtime_timestamps()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status in ('Con Falla', 'Detenida / Con Falla') then
    if tg_op = 'UPDATE' and old.status in ('Con Falla', 'Detenida / Con Falla') and old.downtime_started_at is not null then
      new.downtime_started_at := coalesce(new.downtime_started_at, old.downtime_started_at);
    else
      new.downtime_started_at := coalesce(new.downtime_started_at, now());
    end if;
  else
    new.downtime_started_at := null;
    new.active_fault_description := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assets_downtime_stamp on public.assets;
create trigger trg_assets_downtime_stamp
  before insert or update on public.assets
  for each row
  execute function public.sync_asset_downtime_timestamps();

create table if not exists public.templates (
  id text primary key,
  name text not null,
  description text,
  department text not null default 'Maquinado',
  category text not null,
  estimated_minutes integer default 5,
  frequency text,
  applicable_areas jsonb default '[]'::jsonb,
  items jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.audit_runs (
  id text primary key,
  asset_id text references public.assets(id) on delete set null,
  asset_code text not null,
  asset_name text not null,
  area text not null,
  department text not null default 'Maquinado',
  template_id text,
  template_name text not null,
  category text not null,
  operator_name text not null,
  operator_employee_number text,
  shift text,
  started_at text,
  completed_at text,
  duration_seconds integer default 0,
  score integer default 100,
  cumple_count integer default 0,
  no_cumple_count integer default 0,
  na_count integer default 0,
  answers jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);

create table if not exists public.tickets (
  id text primary key,
  audit_run_id text,
  asset_id text references public.assets(id) on delete set null,
  asset_code text not null,
  asset_name text not null,
  area text not null,
  department text not null default 'Maquinado',
  category text not null,
  item_title text not null,
  description text not null,
  severity text not null,
  status text not null default 'Abierto',
  before_photo_url text,
  after_photo_url text,
  root_cause text,
  resolved_at text,
  resolved_at_iso timestamptz,
  resolved_by text,
  reported_by text not null,
  assigned_to text,
  created_at_label text,
  response_minutes integer,
  created_at timestamptz default now()
);

alter table if exists public.tickets
  add column if not exists resolved_at_iso timestamptz,
  add column if not exists stopped_machine boolean not null default false;

-- Tabla de Notas Técnicas de Mantenimiento por Máquina (Expediente Técnico)
create table if not exists public.machine_maintenance_notes (
  id text primary key,
  asset_id text references public.assets(id) on delete cascade,
  asset_code text not null,
  asset_name text not null,
  department text not null default 'Maquinado',
  note_type text not null default 'Observación',
  title text not null,
  content text not null,
  downtime_minutes integer,
  author_name text not null,
  author_employee_number text,
  created_at_label text,
  created_at timestamptz default now()
);

create index if not exists idx_machine_notes_asset_id on public.machine_maintenance_notes (asset_id);
create index if not exists idx_machine_notes_created_at on public.machine_maintenance_notes (created_at desc);

alter table public.machine_maintenance_notes enable row level security;
drop policy if exists machine_maintenance_notes_all_ops on public.machine_maintenance_notes;
create policy machine_maintenance_notes_all_ops
  on public.machine_maintenance_notes
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- Tabla de perfiles y roles (Maquinista / Supervisor / Admin / Admin Principal)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  employee_number text unique not null,
  full_name text not null,
  role text not null check (role in ('maquinista', 'supervisor', 'admin', 'super_admin')) default 'maquinista',
  title text,
  shift text not null default 'Turno Día',
  department text not null default 'Maquinado',
  area text,
  password_hash text not null, -- Obligatorio para todo el personal (Operadores, Supervisores y Admin)
  active boolean default true,
  is_active boolean not null default true,
  deleted_at timestamptz,
  deleted_by text,
  deletion_reason text,
  created_at timestamptz default now()
);

-- Garantizar columnas Soft Delete en profiles ANTES de crear los RPCs que las consultan
alter table if exists public.profiles
  add column if not exists is_active boolean not null default true,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by text,
  add column if not exists deletion_reason text;

-- Tabla de Incidencias Generales de Planta (Falta de Agua, Apagones, Montacargas, Químicos)
create table if not exists public.plant_incidents (
  id text primary key,
  type text not null check (type in ('falta_agua', 'apagon_luz', 'bajo_combustible', 'falta_quimico')),
  title text not null,
  operational_impact text not null,
  severity text not null check (severity in ('Critica', 'Alta', 'Preventiva')),
  status text not null check (status in ('Activo', 'En Atención', 'Resuelto')) default 'Activo',
  chemical_status text check (chemical_status is null or chemical_status in ('por_terminarse', 'agotado')),
  chemical_name text,
  department text not null default 'Maquinado',
  shift text not null default 'Turno Día',
  reported_by text not null,
  reported_by_employee_number text,
  notes text,
  photo_url text,
  created_at_label text,
  attended_at_label text,
  attended_at timestamptz,
  attended_by text,
  resolved_at_label text,
  resolved_at timestamptz,
  resolved_by text,
  resolution_notes text,
  duration_seconds integer,
  duration_minutes integer,
  created_at timestamptz default now()
);

-- Índices de rendimiento para consultas de planta
create index if not exists idx_tpm_templates_department on public.tpm_templates (department);
create index if not exists idx_tpm_template_items_tpl_order on public.tpm_template_items (template_id, order_index);
create index if not exists idx_assets_template_id on public.assets (template_id);
create index if not exists idx_audit_runs_asset_id on public.audit_runs (asset_id);
create index if not exists idx_tickets_asset_id on public.tickets (asset_id);
create index if not exists idx_profiles_department on public.profiles (department);
create index if not exists idx_plant_incidents_department on public.plant_incidents (department);
create index if not exists idx_plant_incidents_status on public.plant_incidents (status);
create index if not exists idx_plant_incidents_created_at on public.plant_incidents (created_at desc);

alter table public.tpm_templates enable row level security;
drop policy if exists tpm_templates_all_ops on public.tpm_templates;
create policy tpm_templates_all_ops
  on public.tpm_templates
  for all
  to anon, authenticated
  using (true)
  with check (true);

alter table public.tpm_template_items enable row level security;
drop policy if exists tpm_template_items_all_ops on public.tpm_template_items;
create policy tpm_template_items_all_ops
  on public.tpm_template_items
  for all
  to anon, authenticated
  using (true)
  with check (true);

alter table public.plant_incidents enable row level security;

drop policy if exists plant_incidents_all_ops on public.plant_incidents;
create policy plant_incidents_all_ops
  on public.plant_incidents
  for all
  to anon, authenticated
  using (true)
  with check (true);

-- Bucket de Supabase Storage para evidencias fotográficas comprimidas
insert into storage.buckets (id, name, public)
values ('audit-evidence', 'audit-evidence', true)
on conflict (id) do nothing;

-- =============================================================================
-- SEGURIDAD DE CONTRASEÑAS Y PERFILES (pgcrypto bcrypt + RPCs SECURITY DEFINER)
-- =============================================================================
create extension if not exists pgcrypto with schema extensions;

-- 1. Trigger de defensa en profundidad: hashea con bcrypt cualquier contraseña en texto plano
create or replace function public.hash_profile_password_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if new.password_hash is not null
     and length(trim(new.password_hash)) > 0
     and new.password_hash !~ '^\$2[aby]\$[0-9]{2}\$' then
    new.password_hash := extensions.crypt(trim(new.password_hash), extensions.gen_salt('bf', 10));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_hash_profile_password on public.profiles;
create trigger trg_hash_profile_password
  before insert or update of password_hash on public.profiles
  for each row
  execute function public.hash_profile_password_trigger();

revoke all on function public.hash_profile_password_trigger() from public, anon, authenticated;

-- 2. Bloqueo directo a public.profiles y public.user_sessions
alter table public.profiles enable row level security;
drop policy if exists profiles_all_ops on public.profiles;
revoke all on table public.profiles from anon, authenticated, public;

create table if not exists public.user_sessions (
  token text primary key,
  employee_number text not null references public.profiles(employee_number) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_user_sessions_emp on public.user_sessions (employee_number);
create index if not exists idx_user_sessions_expires on public.user_sessions (expires_at);
alter table public.user_sessions enable row level security;
revoke all on table public.user_sessions from anon, authenticated, public;

-- 3. RPC de autenticación server-side con bcrypt + emisión de session_token
create or replace function public.authenticate_employee(
  p_employee_number text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_profile public.profiles%rowtype;
  v_token text;
begin
  if v_clean_emp = '' then
    return jsonb_build_object('ok', false, 'error_code', 'missing_employee');
  end if;

  if v_clean_pwd = '' then
    return jsonb_build_object('ok', false, 'error_code', 'missing_password');
  end if;

  select *
  into v_profile
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error_code', 'not_found');
  end if;

  if coalesce(v_profile.active, true) = false or coalesce(v_profile.is_active, true) = false then
    return jsonb_build_object('ok', false, 'error_code', 'inactive');
  end if;

  if v_profile.password_hash is null
     or extensions.crypt(v_clean_pwd, v_profile.password_hash) <> v_profile.password_hash then
    return jsonb_build_object('ok', false, 'error_code', 'invalid_password');
  end if;

  delete from public.user_sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.user_sessions (token, employee_number, expires_at)
  values (v_token, v_profile.employee_number, now() + interval '7 days');

  return jsonb_build_object(
    'ok', true,
    'session_token', v_token,
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'employee_number', v_profile.employee_number,
      'full_name', v_profile.full_name,
      'role', v_profile.role,
      'title', v_profile.title,
      'shift', v_profile.shift,
      'department', v_profile.department,
      'area', v_profile.area,
      'active', (coalesce(v_profile.active, true) and coalesce(v_profile.is_active, true)),
      'is_active', (coalesce(v_profile.active, true) and coalesce(v_profile.is_active, true))
    )
  );
end;
$$;

create or replace function public.logout_employee_session(p_session_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_session_token is not null and length(trim(p_session_token)) > 0 then
    delete from public.user_sessions where token = trim(p_session_token);
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public._resolve_session_actor(p_session_token text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.profiles%rowtype;
begin
  if p_session_token is null or length(trim(p_session_token)) < 32 then
    return null;
  end if;

  select p.*
  into v_actor
  from public.user_sessions s
  join public.profiles p on p.employee_number = s.employee_number
  where s.token = trim(p_session_token)
    and s.expires_at > now()
    and coalesce(p.active, true) = true
    and coalesce(p.is_active, true) = true
  limit 1;

  if not found then
    return null;
  end if;

  return v_actor;
end;
$$;
revoke all on function public._resolve_session_actor(text) from public, anon, authenticated;

-- 4. RPC de lectura segura del directorio (omite password_hash)
create or replace function public.list_profiles_public()
returns table(
  id uuid,
  employee_number text,
  full_name text,
  role text,
  title text,
  shift text,
  department text,
  area text,
  active boolean,
  created_at timestamptz
)
language sql
security definer
set search_path = public
as $$
  select
    p.id,
    p.employee_number,
    p.full_name,
    p.role,
    p.title,
    p.shift,
    p.department,
    p.area,
    (coalesce(p.active, true) and coalesce(p.is_active, true)) as active,
    p.created_at
  from public.profiles p
  order by p.employee_number;
$$;

-- 5. RPC de alta / edición de personal con sesión verificada, RBAC server-side y bcrypt
create or replace function public.upsert_employee_profile(
  p_employee_number text,
  p_full_name text,
  p_role text,
  p_title text,
  p_shift text,
  p_department text,
  p_area text default null,
  p_password text default null,
  p_active boolean default true,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_actor public.profiles%rowtype;
  v_existing public.profiles%rowtype;
  v_exists boolean := false;
begin
  if v_clean_emp = '' or trim(coalesce(p_full_name, '')) = '' then
    return jsonb_build_object('ok', false, 'error', 'Número de empleado y nombre son obligatorios.');
  end if;

  if p_role not in ('maquinista', 'supervisor', 'admin', 'super_admin') then
    return jsonb_build_object('ok', false, 'error', 'Rol inválido.');
  end if;

  v_actor := public._resolve_session_actor(p_session_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permisos para administrar personal.');
  end if;

  select * into v_existing
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;
  v_exists := found;

  if v_actor.role <> 'super_admin' then
    if p_role <> 'maquinista' or coalesce(p_department, 'Maquinado') <> v_actor.department then
      return jsonb_build_object('ok', false, 'error', 'Solo puedes gestionar operadores de tu propio departamento.');
    end if;
    if v_exists and (v_existing.role <> 'maquinista' or v_existing.department <> v_actor.department) then
      return jsonb_build_object('ok', false, 'error', 'No puedes modificar personal fuera de tu departamento o con rol de líder.');
    end if;
  end if;

  if not v_exists then
    if length(v_clean_pwd) < 4 then
      return jsonb_build_object('ok', false, 'error', 'La contraseña es obligatoria (mínimo 4 caracteres).');
    end if;

    insert into public.profiles (
      employee_number, full_name, role, title, shift, department, area, password_hash, active
    ) values (
      v_clean_emp,
      trim(p_full_name),
      p_role,
      nullif(trim(coalesce(p_title, '')), ''),
      coalesce(nullif(trim(coalesce(p_shift, '')), ''), 'Turno Día'),
      coalesce(nullif(trim(coalesce(p_department, '')), ''), 'Maquinado'),
      nullif(trim(coalesce(p_area, '')), ''),
      extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10)),
      coalesce(p_active, true)
    );
  else
    update public.profiles
    set
      full_name = trim(p_full_name),
      role = p_role,
      title = nullif(trim(coalesce(p_title, '')), ''),
      shift = coalesce(nullif(trim(coalesce(p_shift, '')), ''), shift),
      department = coalesce(nullif(trim(coalesce(p_department, '')), ''), department),
      area = nullif(trim(coalesce(p_area, '')), ''),
      active = coalesce(p_active, active),
      is_active = coalesce(p_active, is_active),
      deleted_at = case when coalesce(p_active, true) = true then null else deleted_at end,
      deleted_by = case when coalesce(p_active, true) = true then null else deleted_by end,
      deletion_reason = case when coalesce(p_active, true) = true then null else deletion_reason end,
      password_hash = case
        when length(v_clean_pwd) >= 4 then extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10))
        else password_hash
      end
    where employee_number = v_clean_emp;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- 6. RPC de restablecimiento de contraseña con sesión verificada, RBAC server-side y bcrypt
create or replace function public.reset_employee_password(
  p_employee_number text,
  p_new_password text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_new_password, ''));
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
begin
  if length(v_clean_pwd) < 4 then
    return jsonb_build_object('ok', false, 'error', 'La nueva contraseña debe tener al menos 4 caracteres.');
  end if;

  v_actor := public._resolve_session_actor(p_session_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permisos para restablecer contraseñas.');
  end if;

  select * into v_target
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Empleado no encontrado.');
  end if;

  if v_actor.role <> 'super_admin' then
    if v_target.role <> 'maquinista' or v_target.department <> v_actor.department then
      return jsonb_build_object('ok', false, 'error', 'Solo puedes restablecer contraseñas de operadores de tu propio departamento.');
    end if;
  end if;

  update public.profiles
  set password_hash = extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10))
  where employee_number = v_clean_emp;

  delete from public.user_sessions where employee_number = v_clean_emp and token <> coalesce(trim(p_session_token), '');

  return jsonb_build_object('ok', true);
end;
$$;

-- 7. RPC de desactivación (Soft Delete ISO 13485) de personal — CERO borrado físico
drop function if exists public.delete_employee_profile(text, text);
create or replace function public.delete_employee_profile(
  p_employee_number text,
  p_session_token text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_reason text := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Baja / desactivación administrativa de usuario');
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
begin
  v_actor := public._resolve_session_actor(p_session_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if v_clean_emp = '' or v_clean_emp = v_actor.employee_number then
    return jsonb_build_object('ok', false, 'error', 'No puedes desactivar tu propia cuenta.');
  end if;

  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permisos para desactivar usuarios.');
  end if;

  select * into v_target
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;

  if not found then
    return jsonb_build_object('ok', true);
  end if;

  if v_actor.role <> 'super_admin' then
    if v_target.role <> 'maquinista' or v_target.department <> v_actor.department then
      return jsonb_build_object('ok', false, 'error', 'Solo puedes desactivar operadores de tu propio departamento.');
    end if;
  end if;

  -- Soft Delete (sin DELETE físico)
  update public.profiles
  set
    active = false,
    is_active = false,
    deleted_at = now(),
    deleted_by = v_actor.full_name || ' (#' || v_actor.employee_number || ')',
    deletion_reason = v_clean_reason
  where employee_number = v_clean_emp;

  -- Revocar sesiones activas del usuario desactivado
  delete from public.user_sessions where employee_number = v_clean_emp;

  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.authenticate_employee(text, text) to anon, authenticated;
grant execute on function public.logout_employee_session(text) to anon, authenticated;
grant execute on function public.list_profiles_public() to anon, authenticated;
grant execute on function public.upsert_employee_profile(text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated;
grant execute on function public.reset_employee_password(text, text, text) to anon, authenticated;
grant execute on function public.delete_employee_profile(text, text, text) to anon, authenticated;

-- =============================================================================
-- CUMPLIMIENTO ISO 9001 / ISO 13485:
-- 1. PISTA DE AUDITORÍA INMUTABLE (`audit_logs`) — SOLO INSERT Y SELECT
-- 2. CONTROL DOCUMENTAL (document_code, version, updated_reason, template_snapshot)
-- 3. CERO BORRADO FÍSICO (Soft Delete: is_active, deleted_at, deleted_by, deletion_reason)
-- =============================================================================

create table if not exists public.audit_logs (
  id text primary key,
  server_timestamp timestamptz not null default now(),
  actor_id text not null,
  actor_name text not null,
  actor_role text not null,
  department text not null default 'Maquinado',
  action_type text not null check (action_type in ('CREATE', 'UPDATE', 'SOFT_DELETE', 'STATUS_CHANGE', 'ARCHIVE_PURGE_MEDIA')),
  entity_type text not null check (entity_type in ('user', 'machine', 'tpm_template', 'ticket', 'plant_incident', 'archive', 'electronic_signature')),
  entity_id text not null,
  old_value jsonb,
  new_value jsonb,
  reason text not null default ''
);

create index if not exists idx_audit_logs_timestamp on public.audit_logs (server_timestamp desc);
create index if not exists idx_audit_logs_department on public.audit_logs (department);
create index if not exists idx_audit_logs_entity on public.audit_logs (entity_type, entity_id);
create index if not exists idx_audit_logs_actor on public.audit_logs (actor_id);

-- RLS estricta: SOLO SELECT e INSERT (prohibido UPDATE y DELETE incluso para super_admin)
alter table public.audit_logs enable row level security;
drop policy if exists audit_logs_select_only on public.audit_logs;
create policy audit_logs_select_only
  on public.audit_logs
  for select
  to anon, authenticated
  using (true);

drop policy if exists audit_logs_insert_only on public.audit_logs;
create policy audit_logs_insert_only
  on public.audit_logs
  for insert
  to anon, authenticated
  with check (true);

revoke update, delete on table public.audit_logs from anon, authenticated, public;

-- Trigger de inmutabilidad absoluta en PostgreSQL (bloquea UPDATE/DELETE a nivel motor)
create or replace function public.prevent_audit_logs_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception 'ISO 13485: La bitácora audit_logs es estrictamente inmutable. Prohibido modificar o eliminar registros.';
end;
$$;

drop trigger if exists trg_audit_logs_immutable on public.audit_logs;
create trigger trg_audit_logs_immutable
  before update or delete on public.audit_logs
  for each row
  execute function public.prevent_audit_logs_mutation();

-- Control documental en plantillas TPM y congelamiento histórico en auditorías
alter table if exists public.tpm_templates
  add column if not exists document_code text not null default 'FOR-TPM-01',
  add column if not exists version integer not null default 1,
  add column if not exists updated_reason text;

alter table if exists public.templates
  add column if not exists document_code text not null default 'FOR-TPM-01',
  add column if not exists version integer not null default 1,
  add column if not exists updated_reason text;

alter table if exists public.audit_runs
  add column if not exists document_code text,
  add column if not exists template_version integer,
  add column if not exists template_snapshot jsonb;

alter table if exists public.audits
  add column if not exists document_code text,
  add column if not exists template_version integer,
  add column if not exists template_snapshot jsonb;

-- Columnas de Soft Delete (Cero borrado físico) en todas las tablas operativas
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array[
    'profiles',
    'assets',
    'machines',
    'tpm_templates',
    'templates',
    'tickets',
    'audit_runs',
    'audits',
    'plant_incidents'
  ] loop
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = v_tbl
    ) then
      execute format('alter table public.%I add column if not exists is_active boolean not null default true', v_tbl);
      execute format('alter table public.%I add column if not exists deleted_at timestamptz', v_tbl);
      execute format('alter table public.%I add column if not exists deleted_by text', v_tbl);
      execute format('alter table public.%I add column if not exists deletion_reason text', v_tbl);
    end if;
  end loop;
end
$$;

-- =============================================================================
-- RESPALDO Y ARCHIVADO MENSUAL + FIRMAS ELECTRÓNICAS (ISO / 21 CFR PART 11)
-- =============================================================================

-- Actualizar restricciones de audit_logs si la tabla ya existía previamente
alter table if exists public.audit_logs drop constraint if exists audit_logs_action_type_check;
alter table if exists public.audit_logs
  add constraint audit_logs_action_type_check
  check (action_type in ('CREATE', 'UPDATE', 'SOFT_DELETE', 'STATUS_CHANGE', 'ARCHIVE_PURGE_MEDIA'));

alter table if exists public.audit_logs drop constraint if exists audit_logs_entity_type_check;
alter table if exists public.audit_logs
  add constraint audit_logs_entity_type_check
  check (entity_type in ('user', 'machine', 'tpm_template', 'ticket', 'plant_incident', 'archive', 'electronic_signature'));

-- Columnas de respaldo/archivado de evidencias sin borrar registros de texto
do $$
declare
  v_tbl text;
begin
  foreach v_tbl in array array['audit_runs', 'audits', 'tickets', 'plant_incidents'] loop
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = v_tbl
    ) then
      execute format('alter table public.%I add column if not exists evidence_archived boolean not null default false', v_tbl);
      execute format('alter table public.%I add column if not exists archive_reference text', v_tbl);
      execute format('alter table public.%I add column if not exists archived_at timestamptz', v_tbl);
      execute format('alter table public.%I add column if not exists archived_by text', v_tbl);
    end if;
  end loop;
end
$$;

-- Tabla inmutable de Firmas Electrónicas (21 CFR Part 11)
create table if not exists public.electronic_signatures (
  id text primary key,
  signed_at timestamptz not null default now(),
  signer_employee_number text not null,
  signer_name text not null,
  signer_role text not null,
  department text not null default 'Maquinado',
  meaning text not null,
  entity_type text not null,
  entity_id text not null,
  archive_reference text,
  verification_method text not null default 'bcrypt_password',
  record_hash text
);

create index if not exists idx_esig_signed_at on public.electronic_signatures (signed_at desc);
create index if not exists idx_esig_entity on public.electronic_signatures (entity_type, entity_id);
create index if not exists idx_esig_signer on public.electronic_signatures (signer_employee_number);

alter table public.electronic_signatures enable row level security;
drop policy if exists esig_select_only on public.electronic_signatures;
create policy esig_select_only
  on public.electronic_signatures
  for select
  to anon, authenticated
  using (true);

drop policy if exists esig_insert_only on public.electronic_signatures;
create policy esig_insert_only
  on public.electronic_signatures
  for insert
  to anon, authenticated
  with check (true);

revoke update, delete on table public.electronic_signatures from anon, authenticated, public;

create or replace function public.prevent_electronic_signatures_mutation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  raise exception '21 CFR Part 11: Las firmas electrónicas son estrictamente inmutables.';
end;
$$;

drop trigger if exists trg_electronic_signatures_immutable on public.electronic_signatures;
create trigger trg_electronic_signatures_immutable
  before update or delete on public.electronic_signatures
  for each row
  execute function public.prevent_electronic_signatures_mutation();

-- RPC de verificación de Firma Electrónica contra bcrypt (sin alterar la sesión actual)
create or replace function public.verify_electronic_signature(
  p_employee_number text,
  p_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_profile public.profiles%rowtype;
begin
  if v_clean_emp = '' or v_clean_pwd = '' then
    return jsonb_build_object('ok', false, 'error', 'Ingresa tu contraseña para firmar.');
  end if;

  select *
  into v_profile
  from public.profiles
  where employee_number = v_clean_emp
    and coalesce(active, true) = true
    and coalesce(is_active, true) = true
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Usuario no encontrado o inactivo.');
  end if;

  if v_profile.password_hash is null
     or extensions.crypt(v_clean_pwd, v_profile.password_hash) <> v_profile.password_hash then
    return jsonb_build_object('ok', false, 'error', 'Contraseña incorrecta. Firma electrónica rechazada.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'verified_at', now(),
    'signer_employee_number', v_profile.employee_number,
    'signer_name', v_profile.full_name,
    'signer_role', v_profile.role
  );
end;
$$;

grant execute on function public.verify_electronic_signature(text, text) to anon, authenticated;

-- Política de eliminación controlada en Storage: NUNCA permite borrar tpm-references/*
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'storage' and table_name = 'objects'
  ) then
    execute 'drop policy if exists audit_evidence_purge_non_reference on storage.objects';
    execute $pol$
      create policy audit_evidence_purge_non_reference
        on storage.objects
        for delete
        to anon, authenticated
        using (
          bucket_id = 'audit-evidence'
          and name not like 'tpm-references/%'
        )
    $pol$;
  end if;
exception
  when insufficient_privilege then
    -- Ignorar si el rol del editor no tiene ownership sobre storage.objects
    null;
end
$$;

-- =============================================================================
-- SUPABASE REALTIME PARA TABLERO EN VIVO (/tablero-en-vivo)
-- =============================================================================
do $$
declare
  v_table text;
begin
  foreach v_table in array array['assets', 'tickets', 'audit_runs', 'plant_incidents', 'audit_logs', 'electronic_signatures'] loop
    if exists (
      select 1
      from information_schema.tables
      where table_schema = 'public' and table_name = v_table
    ) and not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end
$$;
