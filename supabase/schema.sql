-- GembaFlow TPM — Esquema SQL de referencia para Supabase
-- Ejecuta este script en el SQL Editor de tu proyecto Supabase cuando conectes .env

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
  default_template_id text,
  operator text,
  updated_at timestamptz default now()
);

create table if not exists public.templates (
  id text primary key,
  name text not null,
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
  resolved_by text,
  reported_by text not null,
  assigned_to text,
  created_at_label text,
  response_minutes integer,
  created_at timestamptz default now()
);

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
  created_at timestamptz default now()
);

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
create index if not exists idx_audit_runs_asset_id on public.audit_runs (asset_id);
create index if not exists idx_tickets_asset_id on public.tickets (asset_id);
create index if not exists idx_profiles_department on public.profiles (department);
create index if not exists idx_plant_incidents_department on public.plant_incidents (department);
create index if not exists idx_plant_incidents_status on public.plant_incidents (status);
create index if not exists idx_plant_incidents_created_at on public.plant_incidents (created_at desc);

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

  if coalesce(v_profile.active, true) = false then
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
      'active', coalesce(v_profile.active, true)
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
    coalesce(p.active, true) as active,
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

-- 7. RPC de eliminación de personal con sesión verificada y RBAC server-side
create or replace function public.delete_employee_profile(
  p_employee_number text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
begin
  v_actor := public._resolve_session_actor(p_session_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if v_clean_emp = '' or v_clean_emp = v_actor.employee_number then
    return jsonb_build_object('ok', false, 'error', 'No puedes eliminar tu propia cuenta.');
  end if;

  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permisos para eliminar usuarios.');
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
      return jsonb_build_object('ok', false, 'error', 'Solo puedes eliminar operadores de tu propio departamento.');
    end if;
  end if;

  delete from public.profiles where employee_number = v_clean_emp;
  return jsonb_build_object('ok', true);
end;
$$;

grant execute on function public.authenticate_employee(text, text) to anon, authenticated;
grant execute on function public.logout_employee_session(text) to anon, authenticated;
grant execute on function public.list_profiles_public() to anon, authenticated;
grant execute on function public.upsert_employee_profile(text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated;
grant execute on function public.reset_employee_password(text, text, text) to anon, authenticated;
grant execute on function public.delete_employee_profile(text, text) to anon, authenticated;
