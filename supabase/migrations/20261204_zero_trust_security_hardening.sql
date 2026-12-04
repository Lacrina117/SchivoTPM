-- =============================================================================
-- SCHIVO 360 — ZERO TRUST SECURITY HARDENING MIGRATION
-- Controls:
--   1. Server-side WAF Rate Limiting & 5-Attempt Brute-Force Lockout (PostgreSQL)
--   2. Anti-User-Enumeration Generic Auth Responses + Constant-Time Hashing
--   3. Server-Side Session Validation (x-schivo-session header + validate_employee_session)
--   4. Zero Trust RLS across 100% of public tables (ZERO USING (true) / WITH CHECK (true))
--   5. Strict SET search_path = public, pg_temp; on ALL SECURITY DEFINER functions
--   6. Immutable ISO / 21 CFR Part 11 triggers on audit_logs & electronic_signatures
--   7. Strict PostgreSQL CHECK constraints & length bounds on critical inputs
--   8. Supabase Storage bucket MIME/size restrictions & Zero Trust Storage RLS
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- -----------------------------------------------------------------------------
-- 1. INTERNAL SECURITY TABLES (RATE LIMITING + BRUTE-FORCE LOCKOUT)
-- -----------------------------------------------------------------------------
create table if not exists public.security_rate_limits (
  id bigserial primary key,
  action text not null check (length(trim(action)) between 1 and 64),
  scope_key text not null check (length(trim(scope_key)) between 1 and 128),
  created_at timestamptz not null default now()
);

create index if not exists idx_security_rate_limits_lookup
  on public.security_rate_limits (action, scope_key, created_at desc);

alter table public.security_rate_limits enable row level security;
revoke all on table public.security_rate_limits from anon, authenticated, public;
revoke all on sequence public.security_rate_limits_id_seq from anon, authenticated, public;

create table if not exists public.auth_lockouts (
  scope_key text primary key check (length(trim(scope_key)) between 1 and 128),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_auth_lockouts_locked_until
  on public.auth_lockouts (locked_until);

alter table public.auth_lockouts enable row level security;
revoke all on table public.auth_lockouts from anon, authenticated, public;

-- Ensure RLS & zero direct client access on profiles & user_sessions
alter table public.profiles enable row level security;
drop policy if exists profiles_all_ops on public.profiles;
revoke all on table public.profiles from anon, authenticated, public;

alter table public.user_sessions enable row level security;
revoke all on table public.user_sessions from anon, authenticated, public;

-- -----------------------------------------------------------------------------
-- 2. INTERNAL SERVER-SIDE HELPERS (SECURITY DEFINER + search_path = public, pg_temp)
-- -----------------------------------------------------------------------------
create or replace function public._check_rate_limit(
  p_action text,
  p_scope_key text,
  p_max_attempts integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_action text := left(trim(coalesce(p_action, 'unknown')), 64);
  v_scope text := left(trim(coalesce(p_scope_key, 'anonymous')), 128);
  v_count integer := 0;
begin
  -- Periodic cleanup of stale rate-limit windows older than 24 hours
  delete from public.security_rate_limits
  where created_at < now() - interval '24 hours';

  select count(*)
  into v_count
  from public.security_rate_limits
  where action = v_action
    and scope_key = v_scope
    and created_at >= now() - make_interval(secs => greatest(1, p_window_seconds));

  if v_count >= greatest(1, p_max_attempts) then
    return false;
  end if;

  insert into public.security_rate_limits (action, scope_key)
  values (v_action, v_scope);

  return true;
end;
$$;
revoke all on function public._check_rate_limit(text, text, integer, integer) from public, anon, authenticated;

create or replace function public._get_request_session_token()
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_headers_raw text;
  v_headers jsonb;
  v_token text;
begin
  v_headers_raw := current_setting('request.headers', true);
  if v_headers_raw is null or length(v_headers_raw) = 0 then
    return null;
  end if;
  v_headers := v_headers_raw::jsonb;
  v_token := nullif(trim(coalesce(v_headers ->> 'x-schivo-session', '')), '');
  if v_token is null or length(v_token) < 32 or length(v_token) > 128 then
    return null;
  end if;
  return v_token;
exception
  when others then
    return null;
end;
$$;
revoke all on function public._get_request_session_token() from public, anon, authenticated;

create or replace function public._resolve_session_actor(p_session_token text)
returns public.profiles
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_clean_token text := nullif(trim(coalesce(p_session_token, '')), '');
  v_actor public.profiles%rowtype;
begin
  if v_clean_token is null or length(v_clean_token) < 32 or length(v_clean_token) > 128 then
    return null;
  end if;

  select p.*
  into v_actor
  from public.user_sessions s
  join public.profiles p on p.employee_number = s.employee_number
  where s.token = v_clean_token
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

create or replace function public._current_request_actor()
returns public.profiles
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return public._resolve_session_actor(public._get_request_session_token());
end;
$$;
revoke all on function public._current_request_actor() from public, anon, authenticated;

create or replace function public._has_valid_session()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
begin
  v_actor := public._current_request_actor();
  return v_actor.employee_number is not null;
end;
$$;
revoke all on function public._has_valid_session() from public, anon, authenticated;

create or replace function public._actor_is_super_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
begin
  v_actor := public._current_request_actor();
  return v_actor.employee_number is not null and v_actor.role = 'super_admin';
end;
$$;
revoke all on function public._actor_is_super_admin() from public, anon, authenticated;

create or replace function public._actor_is_supervisor()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
begin
  v_actor := public._current_request_actor();
  return v_actor.employee_number is not null
     and v_actor.role in ('super_admin', 'admin', 'supervisor');
end;
$$;
revoke all on function public._actor_is_supervisor() from public, anon, authenticated;

create or replace function public._actor_can_access_department(p_department text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
begin
  v_actor := public._current_request_actor();
  if v_actor.employee_number is null then
    return false;
  end if;
  if v_actor.role = 'super_admin' or v_actor.department = 'Mantenimiento' then
    return true;
  end if;
  return v_actor.department = coalesce(nullif(trim(p_department), ''), 'Maquinado');
end;
$$;
revoke all on function public._actor_can_access_department(text) from public, anon, authenticated;

create or replace function public._actor_matches_employee(p_employee_number text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
begin
  v_actor := public._current_request_actor();
  if v_actor.employee_number is null then
    return false;
  end if;
  return v_actor.employee_number = regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
end;
$$;
revoke all on function public._actor_matches_employee(text) from public, anon, authenticated;

-- Re-harden password hash trigger with strict search_path = public, pg_temp
create or replace function public.hash_profile_password_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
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
revoke all on function public.hash_profile_password_trigger() from public, anon, authenticated;

create or replace function public.sync_asset_downtime_timestamps()
returns trigger
language plpgsql
set search_path = public, pg_temp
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

-- -----------------------------------------------------------------------------
-- 3. IMMUTABILITY TRIGGERS (ISO 13485 / 21 CFR PART 11)
-- -----------------------------------------------------------------------------
create or replace function public.prevent_audit_logs_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Registro inmutable por normativa ISO / 21 CFR Part 11';
end;
$$;

drop trigger if exists trg_audit_logs_immutable on public.audit_logs;
create trigger trg_audit_logs_immutable
  before update or delete on public.audit_logs
  for each row
  execute function public.prevent_audit_logs_mutation();

create or replace function public.prevent_electronic_signatures_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Registro inmutable por normativa ISO / 21 CFR Part 11';
end;
$$;

drop trigger if exists trg_electronic_signatures_immutable on public.electronic_signatures;
create trigger trg_electronic_signatures_immutable
  before update or delete on public.electronic_signatures
  for each row
  execute function public.prevent_electronic_signatures_mutation();

-- -----------------------------------------------------------------------------
-- 4. TICKET / INCIDENT CREATION RATE-LIMITING TRIGGERS (ANTI-SPAM / ANTI-STORAGE FLOOD)
-- -----------------------------------------------------------------------------
create or replace function public.enforce_ticket_creation_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
  v_scope text;
begin
  v_actor := public._current_request_actor();
  v_scope := coalesce(v_actor.employee_number, 'unknown');
  if not public._check_rate_limit('create_ticket', v_scope, 20, 60) then
    raise exception 'Límite de creación de hallazgos excedido. Intenta de nuevo en un minuto.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_ticket_creation_rate_limit() from public, anon, authenticated;

drop trigger if exists trg_tickets_rate_limit on public.tickets;
create trigger trg_tickets_rate_limit
  before insert on public.tickets
  for each row
  execute function public.enforce_ticket_creation_rate_limit();

create or replace function public.enforce_plant_incident_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor public.profiles%rowtype;
  v_scope text;
begin
  v_actor := public._current_request_actor();
  v_scope := coalesce(v_actor.employee_number, 'unknown');
  if not public._check_rate_limit('create_plant_incident', v_scope, 10, 60) then
    raise exception 'Límite de creación de incidencias excedido. Intenta de nuevo en un minuto.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_plant_incident_rate_limit() from public, anon, authenticated;

drop trigger if exists trg_plant_incidents_rate_limit on public.plant_incidents;
create trigger trg_plant_incidents_rate_limit
  before insert on public.plant_incidents
  for each row
  execute function public.enforce_plant_incident_rate_limit();

-- -----------------------------------------------------------------------------
-- 5. HARDENED AUTHENTICATION, SESSION, SIGNATURE & PASSWORD RPCs
-- -----------------------------------------------------------------------------
drop function if exists public.authenticate_employee(text, text);
create or replace function public.authenticate_employee(
  p_employee_number text,
  p_password text,
  p_expected_role_group text default null,
  p_department text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_lock_key text;
  v_lock public.auth_lockouts%rowtype;
  v_profile public.profiles%rowtype;
  v_token text;
  v_dummy_hash constant text := '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
  v_is_super_admin boolean := false;
  v_is_elevated boolean := false;
  v_pwd_valid boolean := false;
  v_next_fails integer := 0;
begin
  if v_clean_emp = '' or length(v_clean_emp) > 32 or v_clean_pwd = '' or length(v_clean_pwd) > 128 then
    return jsonb_build_object(
      'ok', false,
      'error_code', 'invalid_credentials',
      'error', 'Credenciales inválidas o acceso no autorizado.'
    );
  end if;

  v_lock_key := 'login:' || lower(v_clean_emp);

  -- Global & per-account WAF rate limiting
  if not public._check_rate_limit('login_attempt', v_lock_key, 10, 300)
     or not public._check_rate_limit('login_global', 'global', 120, 60) then
    return jsonb_build_object(
      'ok', false,
      'error_code', 'rate_limited',
      'error', 'Demasiados intentos de acceso. Espera unos minutos antes de reintentar.'
    );
  end if;

  -- Check 5-attempt brute-force lockout
  select * into v_lock
  from public.auth_lockouts
  where scope_key = v_lock_key
  limit 1;

  if found and v_lock.locked_until is not null and v_lock.locked_until > now() then
    return jsonb_build_object(
      'ok', false,
      'error_code', 'account_locked',
      'error', 'Acceso bloqueado temporalmente por seguridad tras múltiples intentos fallidos. Intenta de nuevo en 15 minutos.'
    );
  end if;

  select *
  into v_profile
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;

  if not found then
    -- Constant-time dummy bcrypt check to prevent timing-based user enumeration
    perform extensions.crypt(v_clean_pwd, v_dummy_hash);
    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at)
    values (v_lock_key, 1, null, now())
    on conflict (scope_key) do update
      set failed_attempts = case
            when public.auth_lockouts.locked_until is not null and public.auth_lockouts.locked_until <= now() then 1
            else public.auth_lockouts.failed_attempts + 1
          end,
          locked_until = case
            when (case
              when public.auth_lockouts.locked_until is not null and public.auth_lockouts.locked_until <= now() then 1
              else public.auth_lockouts.failed_attempts + 1
            end) >= 5 then now() + interval '15 minutes'
            else null
          end,
          updated_at = now();
    return jsonb_build_object(
      'ok', false,
      'error_code', 'invalid_credentials',
      'error', 'Credenciales inválidas o acceso no autorizado.'
    );
  end if;

  v_pwd_valid := (
    v_profile.password_hash is not null
    and extensions.crypt(v_clean_pwd, v_profile.password_hash) = v_profile.password_hash
  );

  if not v_pwd_valid
     or coalesce(v_profile.active, true) = false
     or coalesce(v_profile.is_active, true) = false then
    v_next_fails := case
      when v_lock.scope_key is null then 1
      when v_lock.locked_until is not null and v_lock.locked_until <= now() then 1
      else v_lock.failed_attempts + 1
    end;

    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at)
    values (
      v_lock_key,
      v_next_fails,
      case when v_next_fails >= 5 then now() + interval '15 minutes' else null end,
      now()
    )
    on conflict (scope_key) do update
      set failed_attempts = excluded.failed_attempts,
          locked_until = excluded.locked_until,
          updated_at = now();

    if v_next_fails >= 5 then
      return jsonb_build_object(
        'ok', false,
        'error_code', 'account_locked',
        'error', 'Acceso bloqueado temporalmente por seguridad tras 5 intentos fallidos. Intenta de nuevo en 15 minutos.'
      );
    end if;

    return jsonb_build_object(
      'ok', false,
      'error_code', 'invalid_credentials',
      'error', 'Credenciales inválidas o acceso no autorizado.'
    );
  end if;

  -- Optional server-side role group & department verification (generic error to avoid leaking role/dept)
  v_is_super_admin := (v_profile.role = 'super_admin');
  v_is_elevated := (v_is_super_admin or v_profile.role in ('supervisor', 'admin'));

  if p_expected_role_group = 'supervisor' and not v_is_elevated then
    return jsonb_build_object(
      'ok', false,
      'error_code', 'invalid_credentials',
      'error', 'Credenciales inválidas o acceso no autorizado para el perfil seleccionado.'
    );
  end if;

  if p_expected_role_group = 'maquinista' and v_is_elevated then
    return jsonb_build_object(
      'ok', false,
      'error_code', 'invalid_credentials',
      'error', 'Credenciales inválidas o acceso no autorizado para el perfil seleccionado.'
    );
  end if;

  if p_department is not null and length(trim(p_department)) > 0 and not v_is_super_admin then
    if coalesce(v_profile.department, 'Maquinado') <> trim(p_department) then
      return jsonb_build_object(
        'ok', false,
        'error_code', 'invalid_credentials',
        'error', 'Credenciales inválidas o acceso no autorizado para el departamento seleccionado.'
      );
    end if;
  end if;

  -- Successful authentication: clear lockout & issue cryptographic session token
  delete from public.auth_lockouts where scope_key = v_lock_key;
  delete from public.user_sessions where expires_at < now();

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.user_sessions (token, employee_number, expires_at)
  values (v_token, v_profile.employee_number, now() + interval '12 hours');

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
      'active', true,
      'is_active', true
    )
  );
end;
$$;

-- Server-side session validation RPC (Zero Trust: never trust localStorage roles/departments)
create or replace function public.validate_employee_session(
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_actor public.profiles%rowtype;
begin
  v_actor := public._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada.');
  end if;

  return jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'id', v_actor.id,
      'employee_number', v_actor.employee_number,
      'full_name', v_actor.full_name,
      'role', v_actor.role,
      'title', v_actor.title,
      'shift', v_actor.shift,
      'department', v_actor.department,
      'area', v_actor.area,
      'active', true,
      'is_active', true
    )
  );
end;
$$;

create or replace function public.logout_employee_session(p_session_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
begin
  if v_token is not null and length(v_token) >= 32 then
    delete from public.user_sessions where token = v_token;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Authenticated directory listing (Zero Trust: requires active session, NEVER exposes password_hash)
drop function if exists public.list_profiles_public();
create or replace function public.list_profiles_public(
  p_session_token text default null
)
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
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_actor public.profiles%rowtype;
begin
  v_actor := public._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return;
  end if;

  if v_actor.role = 'super_admin' or v_actor.department = 'Mantenimiento' then
    return query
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
  else
    return query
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
      where p.department = v_actor.department
      order by p.employee_number;
  end if;
end;
$$;

-- Hardened upsert_employee_profile with strict search_path, validation & rate limit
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
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_actor public.profiles%rowtype;
  v_existing public.profiles%rowtype;
  v_exists boolean := false;
begin
  if v_clean_emp = '' or v_clean_emp !~ '^[A-Za-z0-9_-]{1,32}$' then
    return jsonb_build_object('ok', false, 'error', 'Número de empleado inválido (1-32 caracteres alfanuméricos).');
  end if;

  if length(v_clean_name) < 2 or length(v_clean_name) > 120 then
    return jsonb_build_object('ok', false, 'error', 'El nombre completo debe tener entre 2 y 120 caracteres.');
  end if;

  if p_role not in ('maquinista', 'supervisor', 'admin', 'super_admin') then
    return jsonb_build_object('ok', false, 'error', 'Rol inválido.');
  end if;

  v_actor := public._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if not public._check_rate_limit('upsert_profile', v_actor.employee_number, 20, 300) then
    return jsonb_build_object('ok', false, 'error', 'Límite de modificaciones de personal excedido. Intenta en unos minutos.');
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
    if length(v_clean_pwd) < 4 or length(v_clean_pwd) > 128 then
      return jsonb_build_object('ok', false, 'error', 'La contraseña es obligatoria (4 a 128 caracteres).');
    end if;

    insert into public.profiles (
      employee_number, full_name, role, title, shift, department, area, password_hash, active
    ) values (
      v_clean_emp,
      v_clean_name,
      p_role,
      nullif(left(trim(coalesce(p_title, '')), 120), ''),
      coalesce(nullif(left(trim(coalesce(p_shift, '')), 40), ''), 'Turno Día'),
      coalesce(nullif(left(trim(coalesce(p_department, '')), 40), ''), 'Maquinado'),
      nullif(left(trim(coalesce(p_area, '')), 80), ''),
      extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10)),
      coalesce(p_active, true)
    );
  else
    if length(v_clean_pwd) > 128 then
      return jsonb_build_object('ok', false, 'error', 'Contraseña excede la longitud máxima permitida.');
    end if;
    update public.profiles
    set
      full_name = v_clean_name,
      role = p_role,
      title = nullif(left(trim(coalesce(p_title, '')), 120), ''),
      shift = coalesce(nullif(left(trim(coalesce(p_shift, '')), 40), ''), shift),
      department = coalesce(nullif(left(trim(coalesce(p_department, '')), 40), ''), department),
      area = nullif(left(trim(coalesce(p_area, '')), 80), ''),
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

-- Hardened reset_employee_password with rate limit + search_path = public, pg_temp
create or replace function public.reset_employee_password(
  p_employee_number text,
  p_new_password text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_new_password, ''));
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
begin
  if length(v_clean_pwd) < 4 or length(v_clean_pwd) > 128 then
    return jsonb_build_object('ok', false, 'error', 'La nueva contraseña debe tener entre 4 y 128 caracteres.');
  end if;

  v_actor := public._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.');
  end if;

  if not public._check_rate_limit('password_change', v_actor.employee_number, 5, 900) then
    return jsonb_build_object('ok', false, 'error', 'Límite de cambios de contraseña excedido. Espera 15 minutos antes de reintentar.');
  end if;

  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then
    return jsonb_build_object('ok', false, 'error', 'No tienes permisos para restablecer contraseñas.');
  end if;

  select * into v_target
  from public.profiles
  where employee_number = v_clean_emp
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'No se pudo completar la operación solicitada.');
  end if;

  if v_actor.role <> 'super_admin' then
    if v_target.role <> 'maquinista' or v_target.department <> v_actor.department then
      return jsonb_build_object('ok', false, 'error', 'Solo puedes restablecer contraseñas de operadores de tu propio departamento.');
    end if;
  end if;

  update public.profiles
  set password_hash = extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10))
  where employee_number = v_clean_emp;

  -- Revoke target sessions and clear any stale lockout
  delete from public.user_sessions
  where employee_number = v_clean_emp
    and token <> coalesce(v_token, '');
  delete from public.auth_lockouts where scope_key = 'login:' || lower(v_clean_emp);

  return jsonb_build_object('ok', true);
end;
$$;

-- Hardened delete_employee_profile (ISO 13485 Soft Delete)
create or replace function public.delete_employee_profile(
  p_employee_number text,
  p_session_token text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_reason text := left(coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Baja / desactivación administrativa de usuario'), 500);
  v_actor public.profiles%rowtype;
  v_target public.profiles%rowtype;
begin
  v_actor := public._resolve_session_actor(v_token);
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

  update public.profiles
  set
    active = false,
    is_active = false,
    deleted_at = now(),
    deleted_by = v_actor.full_name || ' (#' || v_actor.employee_number || ')',
    deletion_reason = v_clean_reason
  where employee_number = v_clean_emp;

  delete from public.user_sessions where employee_number = v_clean_emp;

  return jsonb_build_object('ok', true);
end;
$$;

-- Hardened 21 CFR Part 11 Electronic Signature verification with session binding + rate limiting + lockout
drop function if exists public.verify_electronic_signature(text, text);
create or replace function public.verify_electronic_signature(
  p_employee_number text,
  p_password text,
  p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), public._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_actor public.profiles%rowtype;
  v_lock_key text;
  v_lock public.auth_lockouts%rowtype;
  v_next_fails integer := 0;
begin
  if v_clean_emp = '' or v_clean_pwd = '' or length(v_clean_pwd) > 128 then
    return jsonb_build_object('ok', false, 'error', 'Ingresa tu contraseña para completar la firma electrónica.');
  end if;

  -- Zero Trust: signer MUST match the authenticated server session
  v_actor := public._resolve_session_actor(v_token);
  if v_actor.employee_number is null or v_actor.employee_number <> v_clean_emp then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada. Inicia sesión nuevamente para firmar.');
  end if;

  v_lock_key := 'esig:' || lower(v_actor.employee_number);

  if not public._check_rate_limit('electronic_signature', v_lock_key, 8, 900) then
    return jsonb_build_object('ok', false, 'error', 'Demasiados intentos de firma electrónica. Espera 15 minutos antes de reintentar.');
  end if;

  select * into v_lock
  from public.auth_lockouts
  where scope_key = v_lock_key
  limit 1;

  if found and v_lock.locked_until is not null and v_lock.locked_until > now() then
    return jsonb_build_object('ok', false, 'error', 'Firma electrónica bloqueada temporalmente por múltiples intentos fallidos. Espera 15 minutos.');
  end if;

  if v_actor.password_hash is null
     or extensions.crypt(v_clean_pwd, v_actor.password_hash) <> v_actor.password_hash then
    v_next_fails := case
      when v_lock.scope_key is null then 1
      when v_lock.locked_until is not null and v_lock.locked_until <= now() then 1
      else v_lock.failed_attempts + 1
    end;

    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at)
    values (
      v_lock_key,
      v_next_fails,
      case when v_next_fails >= 5 then now() + interval '15 minutes' else null end,
      now()
    )
    on conflict (scope_key) do update
      set failed_attempts = excluded.failed_attempts,
          locked_until = excluded.locked_until,
          updated_at = now();

    return jsonb_build_object('ok', false, 'error', 'Credenciales inválidas. Firma electrónica rechazada.');
  end if;

  delete from public.auth_lockouts where scope_key = v_lock_key;

  return jsonb_build_object(
    'ok', true,
    'verified_at', now(),
    'signer_employee_number', v_actor.employee_number,
    'signer_name', v_actor.full_name,
    'signer_role', v_actor.role
  );
end;
$$;

grant execute on function public._has_valid_session() to anon, authenticated;
grant execute on function public._actor_is_super_admin() to anon, authenticated;
grant execute on function public._actor_is_supervisor() to anon, authenticated;
grant execute on function public._actor_can_access_department(text) to anon, authenticated;
grant execute on function public._actor_matches_employee(text) to anon, authenticated;
grant execute on function public.authenticate_employee(text, text, text, text) to anon, authenticated;
grant execute on function public.validate_employee_session(text) to anon, authenticated;
grant execute on function public.logout_employee_session(text) to anon, authenticated;
grant execute on function public.list_profiles_public(text) to anon, authenticated;
grant execute on function public.upsert_employee_profile(text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated;
grant execute on function public.reset_employee_password(text, text, text) to anon, authenticated;
grant execute on function public.delete_employee_profile(text, text, text) to anon, authenticated;
grant execute on function public.verify_electronic_signature(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 6. ZERO TRUST RLS POLICIES (100% OF PUBLIC TABLES — ZERO USING (true))
-- -----------------------------------------------------------------------------

-- assets
alter table public.assets enable row level security;
drop policy if exists assets_all_ops on public.assets;
drop policy if exists assets_select_scoped on public.assets;
drop policy if exists assets_insert_supervisor on public.assets;
drop policy if exists assets_update_scoped on public.assets;
create policy assets_select_scoped
  on public.assets for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy assets_insert_supervisor
  on public.assets for insert to anon, authenticated
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
create policy assets_update_scoped
  on public.assets for update to anon, authenticated
  using (public._actor_can_access_department(department))
  with check (public._actor_can_access_department(department));
revoke delete on table public.assets from anon, authenticated, public;

-- templates (legacy mirror)
alter table if exists public.templates
  add column if not exists department text not null default 'Maquinado';
alter table public.templates enable row level security;
drop policy if exists templates_all_ops on public.templates;
drop policy if exists templates_select_scoped on public.templates;
drop policy if exists templates_insert_supervisor on public.templates;
drop policy if exists templates_update_supervisor on public.templates;
create policy templates_select_scoped
  on public.templates for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy templates_insert_supervisor
  on public.templates for insert to anon, authenticated
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
create policy templates_update_supervisor
  on public.templates for update to anon, authenticated
  using (public._actor_is_supervisor() and public._actor_can_access_department(department))
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
revoke delete on table public.templates from anon, authenticated, public;

-- tpm_templates
alter table public.tpm_templates enable row level security;
drop policy if exists tpm_templates_all_ops on public.tpm_templates;
drop policy if exists tpm_templates_select_scoped on public.tpm_templates;
drop policy if exists tpm_templates_insert_supervisor on public.tpm_templates;
drop policy if exists tpm_templates_update_supervisor on public.tpm_templates;
create policy tpm_templates_select_scoped
  on public.tpm_templates for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy tpm_templates_insert_supervisor
  on public.tpm_templates for insert to anon, authenticated
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
create policy tpm_templates_update_supervisor
  on public.tpm_templates for update to anon, authenticated
  using (public._actor_is_supervisor() and public._actor_can_access_department(department))
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
revoke delete on table public.tpm_templates from anon, authenticated, public;

-- tpm_template_items
alter table public.tpm_template_items enable row level security;
drop policy if exists tpm_template_items_all_ops on public.tpm_template_items;
drop policy if exists tpm_template_items_select_scoped on public.tpm_template_items;
drop policy if exists tpm_template_items_insert_supervisor on public.tpm_template_items;
drop policy if exists tpm_template_items_update_supervisor on public.tpm_template_items;
drop policy if exists tpm_template_items_delete_supervisor on public.tpm_template_items;
create policy tpm_template_items_select_scoped
  on public.tpm_template_items for select to anon, authenticated
  using (
    exists (
      select 1 from public.tpm_templates t
      where t.id = template_id and public._actor_can_access_department(t.department)
    )
  );
create policy tpm_template_items_insert_supervisor
  on public.tpm_template_items for insert to anon, authenticated
  with check (
    public._actor_is_supervisor()
    and exists (
      select 1 from public.tpm_templates t
      where t.id = template_id and public._actor_can_access_department(t.department)
    )
  );
create policy tpm_template_items_update_supervisor
  on public.tpm_template_items for update to anon, authenticated
  using (
    public._actor_is_supervisor()
    and exists (
      select 1 from public.tpm_templates t
      where t.id = template_id and public._actor_can_access_department(t.department)
    )
  )
  with check (
    public._actor_is_supervisor()
    and exists (
      select 1 from public.tpm_templates t
      where t.id = template_id and public._actor_can_access_department(t.department)
    )
  );
create policy tpm_template_items_delete_supervisor
  on public.tpm_template_items for delete to anon, authenticated
  using (
    public._actor_is_supervisor()
    and exists (
      select 1 from public.tpm_templates t
      where t.id = template_id and public._actor_can_access_department(t.department)
    )
  );

-- audit_runs
alter table public.audit_runs enable row level security;
drop policy if exists audit_runs_all_ops on public.audit_runs;
drop policy if exists audit_runs_select_scoped on public.audit_runs;
drop policy if exists audit_runs_insert_scoped on public.audit_runs;
drop policy if exists audit_runs_update_scoped on public.audit_runs;
create policy audit_runs_select_scoped
  on public.audit_runs for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy audit_runs_insert_scoped
  on public.audit_runs for insert to anon, authenticated
  with check (public._actor_can_access_department(department));
create policy audit_runs_update_scoped
  on public.audit_runs for update to anon, authenticated
  using (
    public._actor_can_access_department(department)
    and (
      public._actor_is_supervisor()
      or (coalesce(is_active, true) = true and public._actor_matches_employee(operator_employee_number))
    )
  )
  with check (
    public._actor_can_access_department(department)
    and (
      public._actor_is_supervisor()
      or (coalesce(is_active, true) = true and public._actor_matches_employee(operator_employee_number))
    )
  );
revoke delete on table public.audit_runs from anon, authenticated, public;

-- tickets
alter table public.tickets enable row level security;
drop policy if exists tickets_all_ops on public.tickets;
drop policy if exists tickets_select_scoped on public.tickets;
drop policy if exists tickets_insert_scoped on public.tickets;
drop policy if exists tickets_update_scoped on public.tickets;
create policy tickets_select_scoped
  on public.tickets for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy tickets_insert_scoped
  on public.tickets for insert to anon, authenticated
  with check (public._actor_can_access_department(department));
create policy tickets_update_scoped
  on public.tickets for update to anon, authenticated
  using (public._actor_can_access_department(department))
  with check (public._actor_can_access_department(department));
revoke delete on table public.tickets from anon, authenticated, public;

-- plant_incidents
alter table public.plant_incidents enable row level security;
drop policy if exists plant_incidents_all_ops on public.plant_incidents;
drop policy if exists plant_incidents_select_scoped on public.plant_incidents;
drop policy if exists plant_incidents_insert_supervisor on public.plant_incidents;
drop policy if exists plant_incidents_update_supervisor on public.plant_incidents;
create policy plant_incidents_select_scoped
  on public.plant_incidents for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy plant_incidents_insert_supervisor
  on public.plant_incidents for insert to anon, authenticated
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
create policy plant_incidents_update_supervisor
  on public.plant_incidents for update to anon, authenticated
  using (public._actor_is_supervisor() and public._actor_can_access_department(department))
  with check (public._actor_is_supervisor() and public._actor_can_access_department(department));
revoke delete on table public.plant_incidents from anon, authenticated, public;

-- machine_maintenance_notes
alter table public.machine_maintenance_notes enable row level security;
drop policy if exists machine_maintenance_notes_all_ops on public.machine_maintenance_notes;
drop policy if exists machine_notes_select_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_insert_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_update_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_delete_supervisor on public.machine_maintenance_notes;
create policy machine_notes_select_scoped
  on public.machine_maintenance_notes for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy machine_notes_insert_scoped
  on public.machine_maintenance_notes for insert to anon, authenticated
  with check (public._actor_can_access_department(department));
create policy machine_notes_update_scoped
  on public.machine_maintenance_notes for update to anon, authenticated
  using (public._actor_can_access_department(department))
  with check (public._actor_can_access_department(department));
create policy machine_notes_delete_supervisor
  on public.machine_maintenance_notes for delete to anon, authenticated
  using (public._actor_is_supervisor() and public._actor_can_access_department(department));

-- audit_logs (APPEND-ONLY IMMUTABLE + SESSION SCOPED)
alter table public.audit_logs enable row level security;
drop policy if exists audit_logs_select_only on public.audit_logs;
drop policy if exists audit_logs_insert_only on public.audit_logs;
create policy audit_logs_select_only
  on public.audit_logs for select to anon, authenticated
  using (public._actor_is_supervisor() and public._actor_can_access_department(department));
create policy audit_logs_insert_only
  on public.audit_logs for insert to anon, authenticated
  with check (public._has_valid_session() and public._actor_can_access_department(department));
revoke update, delete on table public.audit_logs from anon, authenticated, public;

-- electronic_signatures (APPEND-ONLY IMMUTABLE + SIGNER BOUND TO SESSION)
alter table public.electronic_signatures enable row level security;
drop policy if exists esig_select_only on public.electronic_signatures;
drop policy if exists esig_insert_only on public.electronic_signatures;
create policy esig_select_only
  on public.electronic_signatures for select to anon, authenticated
  using (public._actor_can_access_department(department));
create policy esig_insert_only
  on public.electronic_signatures for insert to anon, authenticated
  with check (
    public._has_valid_session()
    and public._actor_matches_employee(signer_employee_number)
    and public._actor_can_access_department(department)
  );
revoke update, delete on table public.electronic_signatures from anon, authenticated, public;

-- -----------------------------------------------------------------------------
-- 7. STRICT POSTGRESQL CHECK CONSTRAINTS & LENGTH BOUNDS
-- -----------------------------------------------------------------------------
alter table public.profiles drop constraint if exists chk_profiles_emp_len;
alter table public.profiles add constraint chk_profiles_emp_len
  check (length(trim(employee_number)) between 1 and 32);

alter table public.profiles drop constraint if exists chk_profiles_name_len;
alter table public.profiles add constraint chk_profiles_name_len
  check (length(trim(full_name)) between 1 and 120);

alter table public.assets drop constraint if exists chk_assets_code_len;
alter table public.assets add constraint chk_assets_code_len
  check (length(trim(code)) between 1 and 64);

alter table public.assets drop constraint if exists chk_assets_name_len;
alter table public.assets add constraint chk_assets_name_len
  check (length(trim(name)) between 1 and 150);

alter table public.assets drop constraint if exists chk_assets_compliance_range;
alter table public.assets add constraint chk_assets_compliance_range
  check (last_compliance is null or (last_compliance between 0 and 100));

alter table public.tickets drop constraint if exists chk_tickets_title_len;
alter table public.tickets add constraint chk_tickets_title_len
  check (length(trim(item_title)) between 1 and 250);

alter table public.tickets drop constraint if exists chk_tickets_desc_len;
alter table public.tickets add constraint chk_tickets_desc_len
  check (length(trim(description)) between 1 and 2000);

alter table public.tickets drop constraint if exists chk_tickets_root_cause_len;
alter table public.tickets add constraint chk_tickets_root_cause_len
  check (root_cause is null or length(root_cause) <= 2000);

alter table public.audit_runs drop constraint if exists chk_audit_runs_score_range;
alter table public.audit_runs add constraint chk_audit_runs_score_range
  check (score between 0 and 100);

alter table public.audit_logs drop constraint if exists chk_audit_logs_reason_len;
alter table public.audit_logs add constraint chk_audit_logs_reason_len
  check (length(reason) <= 1000);

alter table public.electronic_signatures drop constraint if exists chk_esig_meaning_len;
alter table public.electronic_signatures add constraint chk_esig_meaning_len
  check (length(trim(meaning)) between 3 and 500);

alter table public.machine_maintenance_notes drop constraint if exists chk_machine_notes_len;
alter table public.machine_maintenance_notes add constraint chk_machine_notes_len
  check (length(trim(title)) between 1 and 200 and length(trim(content)) between 1 and 3000);

-- -----------------------------------------------------------------------------
-- 8. HARDENED SUPABASE STORAGE BUCKET & ZERO TRUST OBJECT POLICIES
-- -----------------------------------------------------------------------------
update storage.buckets
set
  file_size_limit = 2097152, -- 2 MB max per evidence image
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'audit-evidence';

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'storage' and table_name = 'objects'
  ) then
    execute 'drop policy if exists audit_evidence_public_read on storage.objects';
    execute 'drop policy if exists audit_evidence_public_insert on storage.objects';
    execute 'drop policy if exists audit_evidence_public_update on storage.objects';
    execute 'drop policy if exists audit_evidence_purge_non_reference on storage.objects';

    -- Read only verified image extensions from audit-evidence bucket (needed for <img> tags & PDF export)
    execute $pol$
      create policy audit_evidence_public_read
        on storage.objects
        for select
        to anon, authenticated
        using (
          bucket_id = 'audit-evidence'
          and lower(name) ~ '\.(jpg|jpeg|png|webp)$'
        )
    $pol$;

    -- Upload ONLY with active verified server session AND strict raster image extension (blocks .svg/.html/.js)
    execute $pol$
      create policy audit_evidence_public_insert
        on storage.objects
        for insert
        to anon, authenticated
        with check (
          bucket_id = 'audit-evidence'
          and public._has_valid_session()
          and lower(name) ~ '\.(jpg|jpeg|png|webp)$'
          and lower(name) !~ '\.(svg|svgz|html|htm|js|mjs|xml|xhtml|php)'
          and name not like '%..%'
        )
    $pol$;

    -- Update ONLY with active verified server session AND strict raster image extension
    execute $pol$
      create policy audit_evidence_public_update
        on storage.objects
        for update
        to anon, authenticated
        using (
          bucket_id = 'audit-evidence'
          and public._has_valid_session()
          and lower(name) ~ '\.(jpg|jpeg|png|webp)$'
        )
        with check (
          bucket_id = 'audit-evidence'
          and public._has_valid_session()
          and lower(name) ~ '\.(jpg|jpeg|png|webp)$'
          and name not like '%..%'
        )
    $pol$;

    -- Controlled Media Purge: ONLY super_admin session AND NEVER tpm-references/*
    execute $pol$
      create policy audit_evidence_purge_non_reference
        on storage.objects
        for delete
        to anon, authenticated
        using (
          bucket_id = 'audit-evidence'
          and public._actor_is_super_admin()
          and name not like 'tpm-references/%'
          and name not like '%/tpm-references/%'
          and name not like '%..%'
        )
    $pol$;
  end if;
exception
  when insufficient_privilege then
    null;
end
$$;
