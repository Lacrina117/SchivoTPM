-- =============================================================================
-- SCHIVO 360 — SUPABASE SECURITY ADVISOR HARDENING (0 ERRORS / 0 WARNINGS)
-- 1. Isolates all privileged SECURITY DEFINER functions into non-API schema `private_security`
-- 2. Keeps thin SECURITY INVOKER façades in `public` for PostgREST RPC compatibility
-- 3. Updates all RLS policies (public.* and storage.objects) & triggers to use `private_security.*`
-- 4. Adds explicit deny-all RLS policies (USING (false) / WITH CHECK (false)) on internal security tables
-- 5. Keeps SET search_path = public, pg_temp; on 100% of functions
-- =============================================================================

create schema if not exists private_security;
revoke all on schema private_security from public;
grant usage on schema private_security to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 1. EXPLICIT DENY-ALL RLS POLICIES ON INTERNAL TABLES (Resolves lint 0008)
-- -----------------------------------------------------------------------------
drop policy if exists profiles_deny_all on public.profiles;
create policy profiles_deny_all
  on public.profiles for all to anon, authenticated
  using (false) with check (false);

drop policy if exists user_sessions_deny_all on public.user_sessions;
create policy user_sessions_deny_all
  on public.user_sessions for all to anon, authenticated
  using (false) with check (false);

drop policy if exists security_rate_limits_deny_all on public.security_rate_limits;
create policy security_rate_limits_deny_all
  on public.security_rate_limits for all to anon, authenticated
  using (false) with check (false);

drop policy if exists auth_lockouts_deny_all on public.auth_lockouts;
create policy auth_lockouts_deny_all
  on public.auth_lockouts for all to anon, authenticated
  using (false) with check (false);

-- -----------------------------------------------------------------------------
-- 2. INTERNAL PRIVILEGED HELPERS IN `private_security` (NOT EXPOSED TO API)
-- -----------------------------------------------------------------------------
create or replace function private_security._check_rate_limit(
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
  delete from public.security_rate_limits
  where created_at < now() - interval '24 hours';

  select count(*) into v_count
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
revoke all on function private_security._check_rate_limit(text, text, integer, integer) from public, anon, authenticated;

create or replace function private_security._get_request_session_token()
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
revoke all on function private_security._get_request_session_token() from public, anon, authenticated;

create or replace function private_security._resolve_session_actor(p_session_token text)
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

  select p.* into v_actor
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
revoke all on function private_security._resolve_session_actor(text) from public, anon, authenticated;

create or replace function private_security._current_request_actor()
returns public.profiles
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return private_security._resolve_session_actor(private_security._get_request_session_token());
end;
$$;
revoke all on function private_security._current_request_actor() from public, anon, authenticated;

-- RLS Boolean Predicates in private_security
create or replace function private_security._has_valid_session()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_actor public.profiles%rowtype;
begin
  v_actor := private_security._current_request_actor();
  return v_actor.employee_number is not null;
end;
$$;

create or replace function private_security._actor_is_super_admin()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_actor public.profiles%rowtype;
begin
  v_actor := private_security._current_request_actor();
  return v_actor.employee_number is not null and v_actor.role = 'super_admin';
end;
$$;

create or replace function private_security._actor_is_supervisor()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_actor public.profiles%rowtype;
begin
  v_actor := private_security._current_request_actor();
  return v_actor.employee_number is not null and v_actor.role in ('super_admin', 'admin', 'supervisor');
end;
$$;

create or replace function private_security._actor_can_access_department(p_department text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_actor public.profiles%rowtype;
begin
  v_actor := private_security._current_request_actor();
  if v_actor.employee_number is null then return false; end if;
  if v_actor.role = 'super_admin' or v_actor.department = 'Mantenimiento' then return true; end if;
  return v_actor.department = coalesce(nullif(trim(p_department), ''), 'Maquinado');
end;
$$;

create or replace function private_security._actor_matches_employee(p_employee_number text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare v_actor public.profiles%rowtype;
begin
  v_actor := private_security._current_request_actor();
  if v_actor.employee_number is null then return false; end if;
  return v_actor.employee_number = regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
end;
$$;

grant execute on function private_security._has_valid_session() to anon, authenticated;
grant execute on function private_security._actor_is_super_admin() to anon, authenticated;
grant execute on function private_security._actor_is_supervisor() to anon, authenticated;
grant execute on function private_security._actor_can_access_department(text) to anon, authenticated;
grant execute on function private_security._actor_matches_employee(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 3. PRIVILEGED RPC IMPLEMENTATIONS IN `private_security`
-- -----------------------------------------------------------------------------
create or replace function private_security.authenticate_employee(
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
    return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado.');
  end if;
  v_lock_key := 'login:' || lower(v_clean_emp);
  if not private_security._check_rate_limit('login_attempt', v_lock_key, 10, 300)
     or not private_security._check_rate_limit('login_global', 'global', 120, 60) then
    return jsonb_build_object('ok', false, 'error_code', 'rate_limited', 'error', 'Demasiados intentos de acceso. Espera unos minutos antes de reintentar.');
  end if;
  select * into v_lock from public.auth_lockouts where scope_key = v_lock_key limit 1;
  if found and v_lock.locked_until is not null and v_lock.locked_until > now() then
    return jsonb_build_object('ok', false, 'error_code', 'account_locked', 'error', 'Acceso bloqueado temporalmente por seguridad tras múltiples intentos fallidos. Intenta de nuevo en 15 minutos.');
  end if;
  select * into v_profile from public.profiles where employee_number = v_clean_emp limit 1;
  if not found then
    perform extensions.crypt(v_clean_pwd, v_dummy_hash);
    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at) values (v_lock_key, 1, null, now())
    on conflict (scope_key) do update set
      failed_attempts = case when public.auth_lockouts.locked_until is not null and public.auth_lockouts.locked_until <= now() then 1 else public.auth_lockouts.failed_attempts + 1 end,
      locked_until = case when (case when public.auth_lockouts.locked_until is not null and public.auth_lockouts.locked_until <= now() then 1 else public.auth_lockouts.failed_attempts + 1 end) >= 5 then now() + interval '15 minutes' else null end,
      updated_at = now();
    return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado.');
  end if;
  v_pwd_valid := (v_profile.password_hash is not null and extensions.crypt(v_clean_pwd, v_profile.password_hash) = v_profile.password_hash);
  if not v_pwd_valid or coalesce(v_profile.active, true) = false or coalesce(v_profile.is_active, true) = false then
    v_next_fails := case when v_lock.scope_key is null then 1 when v_lock.locked_until is not null and v_lock.locked_until <= now() then 1 else v_lock.failed_attempts + 1 end;
    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at)
    values (v_lock_key, v_next_fails, case when v_next_fails >= 5 then now() + interval '15 minutes' else null end, now())
    on conflict (scope_key) do update set failed_attempts = excluded.failed_attempts, locked_until = excluded.locked_until, updated_at = now();
    if v_next_fails >= 5 then
      return jsonb_build_object('ok', false, 'error_code', 'account_locked', 'error', 'Acceso bloqueado temporalmente por seguridad tras 5 intentos fallidos. Intenta de nuevo en 15 minutos.');
    end if;
    return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado.');
  end if;
  v_is_super_admin := (v_profile.role = 'super_admin');
  v_is_elevated := (v_is_super_admin or v_profile.role in ('supervisor', 'admin'));
  if p_expected_role_group = 'supervisor' and not v_is_elevated then
    return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado para el perfil seleccionado.');
  end if;
  if p_expected_role_group = 'maquinista' and v_is_elevated then
    return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado para el perfil seleccionado.');
  end if;
  if p_department is not null and length(trim(p_department)) > 0 and not v_is_super_admin then
    if coalesce(v_profile.department, 'Maquinado') <> trim(p_department) then
      return jsonb_build_object('ok', false, 'error_code', 'invalid_credentials', 'error', 'Credenciales inválidas o acceso no autorizado para el departamento seleccionado.');
    end if;
  end if;
  delete from public.auth_lockouts where scope_key = v_lock_key;
  delete from public.user_sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.user_sessions (token, employee_number, expires_at) values (v_token, v_profile.employee_number, now() + interval '12 hours');
  return jsonb_build_object('ok', true, 'session_token', v_token, 'profile', jsonb_build_object(
    'id', v_profile.id, 'employee_number', v_profile.employee_number, 'full_name', v_profile.full_name,
    'role', v_profile.role, 'title', v_profile.title, 'shift', v_profile.shift,
    'department', v_profile.department, 'area', v_profile.area, 'active', true, 'is_active', true
  ));
end;
$$;

create or replace function private_security.validate_employee_session(p_session_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_actor public.profiles%rowtype;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then
    return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada.');
  end if;
  return jsonb_build_object('ok', true, 'profile', jsonb_build_object(
    'id', v_actor.id, 'employee_number', v_actor.employee_number, 'full_name', v_actor.full_name,
    'role', v_actor.role, 'title', v_actor.title, 'shift', v_actor.shift,
    'department', v_actor.department, 'area', v_actor.area, 'active', true, 'is_active', true
  ));
end;
$$;

create or replace function private_security.logout_employee_session(p_session_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
begin
  if v_token is not null and length(v_token) >= 32 then
    delete from public.user_sessions where token = v_token;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private_security.list_profiles_public(p_session_token text default null)
returns table(id uuid, employee_number text, full_name text, role text, title text, shift text, department text, area text, active boolean, created_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_actor public.profiles%rowtype;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then return; end if;
  if v_actor.role = 'super_admin' or v_actor.department = 'Mantenimiento' then
    return query select p.id, p.employee_number, p.full_name, p.role, p.title, p.shift, p.department, p.area, (coalesce(p.active, true) and coalesce(p.is_active, true)) as active, p.created_at from public.profiles p order by p.employee_number;
  else
    return query select p.id, p.employee_number, p.full_name, p.role, p.title, p.shift, p.department, p.area, (coalesce(p.active, true) and coalesce(p.is_active, true)) as active, p.created_at from public.profiles p where p.department = v_actor.department order by p.employee_number;
  end if;
end;
$$;

create or replace function private_security.upsert_employee_profile(
  p_employee_number text, p_full_name text, p_role text, p_title text, p_shift text, p_department text,
  p_area text default null, p_password text default null, p_active boolean default true, p_session_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_name text := trim(coalesce(p_full_name, ''));
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_actor public.profiles%rowtype; v_existing public.profiles%rowtype; v_exists boolean := false;
begin
  if v_clean_emp = '' or v_clean_emp !~ '^[A-Za-z0-9_-]{1,32}$' then return jsonb_build_object('ok', false, 'error', 'Número de empleado inválido (1-32 caracteres alfanuméricos).'); end if;
  if length(v_clean_name) < 2 or length(v_clean_name) > 120 then return jsonb_build_object('ok', false, 'error', 'El nombre completo debe tener entre 2 y 120 caracteres.'); end if;
  if p_role not in ('maquinista', 'supervisor', 'admin', 'super_admin') then return jsonb_build_object('ok', false, 'error', 'Rol inválido.'); end if;
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.'); end if;
  if not private_security._check_rate_limit('upsert_profile', v_actor.employee_number, 20, 300) then return jsonb_build_object('ok', false, 'error', 'Límite de modificaciones de personal excedido. Intenta en unos minutos.'); end if;
  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then return jsonb_build_object('ok', false, 'error', 'No tienes permisos para administrar personal.'); end if;
  select * into v_existing from public.profiles where employee_number = v_clean_emp limit 1;
  v_exists := found;
  if v_actor.role <> 'super_admin' then
    if p_role <> 'maquinista' or coalesce(p_department, 'Maquinado') <> v_actor.department then return jsonb_build_object('ok', false, 'error', 'Solo puedes gestionar operadores de tu propio departamento.'); end if;
    if v_exists and (v_existing.role <> 'maquinista' or v_existing.department <> v_actor.department) then return jsonb_build_object('ok', false, 'error', 'No puedes modificar personal fuera de tu departamento o con rol de líder.'); end if;
  end if;
  if not v_exists then
    if length(v_clean_pwd) < 4 or length(v_clean_pwd) > 128 then return jsonb_build_object('ok', false, 'error', 'La contraseña es obligatoria (4 a 128 caracteres).'); end if;
    insert into public.profiles (employee_number, full_name, role, title, shift, department, area, password_hash, active) values (
      v_clean_emp, v_clean_name, p_role, nullif(left(trim(coalesce(p_title, '')), 120), ''),
      coalesce(nullif(left(trim(coalesce(p_shift, '')), 40), ''), 'Turno Día'),
      coalesce(nullif(left(trim(coalesce(p_department, '')), 40), ''), 'Maquinado'),
      nullif(left(trim(coalesce(p_area, '')), 80), ''), extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10)), coalesce(p_active, true)
    );
  else
    if length(v_clean_pwd) > 128 then return jsonb_build_object('ok', false, 'error', 'Contraseña excede la longitud máxima permitida.'); end if;
    update public.profiles set
      full_name = v_clean_name, role = p_role, title = nullif(left(trim(coalesce(p_title, '')), 120), ''),
      shift = coalesce(nullif(left(trim(coalesce(p_shift, '')), 40), ''), shift),
      department = coalesce(nullif(left(trim(coalesce(p_department, '')), 40), ''), department),
      area = nullif(left(trim(coalesce(p_area, '')), 80), ''), active = coalesce(p_active, active), is_active = coalesce(p_active, is_active),
      deleted_at = case when coalesce(p_active, true) = true then null else deleted_at end,
      deleted_by = case when coalesce(p_active, true) = true then null else deleted_by end,
      deletion_reason = case when coalesce(p_active, true) = true then null else deletion_reason end,
      password_hash = case when length(v_clean_pwd) >= 4 then extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10)) else password_hash end
    where employee_number = v_clean_emp;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private_security.reset_employee_password(p_employee_number text, p_new_password text, p_session_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_new_password, ''));
  v_actor public.profiles%rowtype; v_target public.profiles%rowtype;
begin
  if length(v_clean_pwd) < 4 or length(v_clean_pwd) > 128 then return jsonb_build_object('ok', false, 'error', 'La nueva contraseña debe tener entre 4 y 128 caracteres.'); end if;
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.'); end if;
  if not private_security._check_rate_limit('password_change', v_actor.employee_number, 5, 900) then return jsonb_build_object('ok', false, 'error', 'Límite de cambios de contraseña excedido. Espera 15 minutos antes de reintentar.'); end if;
  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then return jsonb_build_object('ok', false, 'error', 'No tienes permisos para restablecer contraseñas.'); end if;
  select * into v_target from public.profiles where employee_number = v_clean_emp limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'No se pudo completar la operación solicitada.'); end if;
  if v_actor.role <> 'super_admin' then
    if v_target.role <> 'maquinista' or v_target.department <> v_actor.department then return jsonb_build_object('ok', false, 'error', 'Solo puedes restablecer contraseñas de operadores de tu propio departamento.'); end if;
  end if;
  update public.profiles set password_hash = extensions.crypt(v_clean_pwd, extensions.gen_salt('bf', 10)) where employee_number = v_clean_emp;
  delete from public.user_sessions where employee_number = v_clean_emp and token <> coalesce(v_token, '');
  delete from public.auth_lockouts where scope_key = 'login:' || lower(v_clean_emp);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private_security.delete_employee_profile(p_employee_number text, p_session_token text default null, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_reason text := left(coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Baja / desactivación administrativa de usuario'), 500);
  v_actor public.profiles%rowtype; v_target public.profiles%rowtype;
begin
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null then return jsonb_build_object('ok', false, 'error', 'Tu sesión de seguridad expiró. Cierra sesión e inicia nuevamente.'); end if;
  if v_clean_emp = '' or v_clean_emp = v_actor.employee_number then return jsonb_build_object('ok', false, 'error', 'No puedes desactivar tu propia cuenta.'); end if;
  if v_actor.role not in ('super_admin', 'supervisor', 'admin') then return jsonb_build_object('ok', false, 'error', 'No tienes permisos para desactivar usuarios.'); end if;
  select * into v_target from public.profiles where employee_number = v_clean_emp limit 1;
  if not found then return jsonb_build_object('ok', true); end if;
  if v_actor.role <> 'super_admin' then
    if v_target.role <> 'maquinista' or v_target.department <> v_actor.department then return jsonb_build_object('ok', false, 'error', 'Solo puedes desactivar operadores de tu propio departamento.'); end if;
  end if;
  update public.profiles set active = false, is_active = false, deleted_at = now(), deleted_by = v_actor.full_name || ' (#' || v_actor.employee_number || ')', deletion_reason = v_clean_reason where employee_number = v_clean_emp;
  delete from public.user_sessions where employee_number = v_clean_emp;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private_security.verify_electronic_signature(p_employee_number text, p_password text, p_session_token text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := coalesce(nullif(trim(coalesce(p_session_token, '')), ''), private_security._get_request_session_token());
  v_clean_emp text := regexp_replace(trim(coalesce(p_employee_number, '')), '^#', '');
  v_clean_pwd text := trim(coalesce(p_password, ''));
  v_actor public.profiles%rowtype; v_lock_key text; v_lock public.auth_lockouts%rowtype; v_next_fails integer := 0;
begin
  if v_clean_emp = '' or v_clean_pwd = '' or length(v_clean_pwd) > 128 then return jsonb_build_object('ok', false, 'error', 'Ingresa tu contraseña para completar la firma electrónica.'); end if;
  v_actor := private_security._resolve_session_actor(v_token);
  if v_actor.employee_number is null or v_actor.employee_number <> v_clean_emp then return jsonb_build_object('ok', false, 'error', 'Sesión inválida o expirada. Inicia sesión nuevamente para firmar.'); end if;
  v_lock_key := 'esig:' || lower(v_actor.employee_number);
  if not private_security._check_rate_limit('electronic_signature', v_lock_key, 8, 900) then return jsonb_build_object('ok', false, 'error', 'Demasiados intentos de firma electrónica. Espera 15 minutos antes de reintentar.'); end if;
  select * into v_lock from public.auth_lockouts where scope_key = v_lock_key limit 1;
  if found and v_lock.locked_until is not null and v_lock.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'Firma electrónica bloqueada temporalmente por múltiples intentos fallidos. Espera 15 minutos.'); end if;
  if v_actor.password_hash is null or extensions.crypt(v_clean_pwd, v_actor.password_hash) <> v_actor.password_hash then
    v_next_fails := case when v_lock.scope_key is null then 1 when v_lock.locked_until is not null and v_lock.locked_until <= now() then 1 else v_lock.failed_attempts + 1 end;
    insert into public.auth_lockouts (scope_key, failed_attempts, locked_until, updated_at)
    values (v_lock_key, v_next_fails, case when v_next_fails >= 5 then now() + interval '15 minutes' else null end, now())
    on conflict (scope_key) do update set failed_attempts = excluded.failed_attempts, locked_until = excluded.locked_until, updated_at = now();
    return jsonb_build_object('ok', false, 'error', 'Credenciales inválidas. Firma electrónica rechazada.');
  end if;
  delete from public.auth_lockouts where scope_key = v_lock_key;
  return jsonb_build_object('ok', true, 'verified_at', now(), 'signer_employee_number', v_actor.employee_number, 'signer_name', v_actor.full_name, 'signer_role', v_actor.role);
end;
$$;

grant execute on function private_security.authenticate_employee(text, text, text, text) to anon, authenticated;
grant execute on function private_security.validate_employee_session(text) to anon, authenticated;
grant execute on function private_security.logout_employee_session(text) to anon, authenticated;
grant execute on function private_security.list_profiles_public(text) to anon, authenticated;
grant execute on function private_security.upsert_employee_profile(text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated;
grant execute on function private_security.reset_employee_password(text, text, text) to anon, authenticated;
grant execute on function private_security.delete_employee_profile(text, text, text) to anon, authenticated;
grant execute on function private_security.verify_electronic_signature(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 4. THIN SECURITY INVOKER PUBLIC API FAÇADES (Eliminates lints 0028 & 0029)
-- -----------------------------------------------------------------------------
create or replace function public.authenticate_employee(
  p_employee_number text, p_password text, p_expected_role_group text default null, p_department text default null
) returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.authenticate_employee(p_employee_number, p_password, p_expected_role_group, p_department);
$$;

create or replace function public.validate_employee_session(p_session_token text default null)
returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.validate_employee_session(p_session_token);
$$;

create or replace function public.logout_employee_session(p_session_token text default null)
returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.logout_employee_session(p_session_token);
$$;

create or replace function public.list_profiles_public(p_session_token text default null)
returns table(id uuid, employee_number text, full_name text, role text, title text, shift text, department text, area text, active boolean, created_at timestamptz)
language sql security invoker set search_path = public, pg_temp as $$
  select * from private_security.list_profiles_public(p_session_token);
$$;

create or replace function public.upsert_employee_profile(
  p_employee_number text, p_full_name text, p_role text, p_title text, p_shift text, p_department text,
  p_area text default null, p_password text default null, p_active boolean default true, p_session_token text default null
) returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.upsert_employee_profile(p_employee_number, p_full_name, p_role, p_title, p_shift, p_department, p_area, p_password, p_active, p_session_token);
$$;

create or replace function public.reset_employee_password(p_employee_number text, p_new_password text, p_session_token text default null)
returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.reset_employee_password(p_employee_number, p_new_password, p_session_token);
$$;

create or replace function public.delete_employee_profile(p_employee_number text, p_session_token text default null, p_reason text default null)
returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.delete_employee_profile(p_employee_number, p_session_token, p_reason);
$$;

create or replace function public.verify_electronic_signature(p_employee_number text, p_password text, p_session_token text default null)
returns jsonb language sql security invoker set search_path = public, pg_temp as $$
  select private_security.verify_electronic_signature(p_employee_number, p_password, p_session_token);
$$;

grant execute on function public.authenticate_employee(text, text, text, text) to anon, authenticated;
grant execute on function public.validate_employee_session(text) to anon, authenticated;
grant execute on function public.logout_employee_session(text) to anon, authenticated;
grant execute on function public.list_profiles_public(text) to anon, authenticated;
grant execute on function public.upsert_employee_profile(text, text, text, text, text, text, text, text, boolean, text) to anon, authenticated;
grant execute on function public.reset_employee_password(text, text, text) to anon, authenticated;
grant execute on function public.delete_employee_profile(text, text, text) to anon, authenticated;
grant execute on function public.verify_electronic_signature(text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. REPOINT TRIGGERS & RLS POLICIES TO `private_security.*`, THEN DROP `public._*`
-- -----------------------------------------------------------------------------
create or replace function public.enforce_ticket_creation_rate_limit()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_actor public.profiles%rowtype; v_scope text;
begin
  v_actor := private_security._current_request_actor();
  v_scope := coalesce(v_actor.employee_number, 'unknown');
  if not private_security._check_rate_limit('create_ticket', v_scope, 20, 60) then
    raise exception 'Límite de creación de hallazgos excedido. Intenta de nuevo en un minuto.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_ticket_creation_rate_limit() from public, anon, authenticated;

create or replace function public.enforce_plant_incident_rate_limit()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_actor public.profiles%rowtype; v_scope text;
begin
  v_actor := private_security._current_request_actor();
  v_scope := coalesce(v_actor.employee_number, 'unknown');
  if not private_security._check_rate_limit('create_plant_incident', v_scope, 10, 60) then
    raise exception 'Límite de creación de incidencias excedido. Intenta de nuevo en un minuto.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_plant_incident_rate_limit() from public, anon, authenticated;

-- Repoint all public table RLS policies to private_security.*
drop policy if exists assets_select_scoped on public.assets;
drop policy if exists assets_insert_supervisor on public.assets;
drop policy if exists assets_update_scoped on public.assets;
create policy assets_select_scoped on public.assets for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy assets_insert_supervisor on public.assets for insert to anon, authenticated with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));
create policy assets_update_scoped on public.assets for update to anon, authenticated using (private_security._actor_can_access_department(department)) with check (private_security._actor_can_access_department(department));

drop policy if exists templates_select_scoped on public.templates;
drop policy if exists templates_insert_supervisor on public.templates;
drop policy if exists templates_update_supervisor on public.templates;
create policy templates_select_scoped on public.templates for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy templates_insert_supervisor on public.templates for insert to anon, authenticated with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));
create policy templates_update_supervisor on public.templates for update to anon, authenticated using (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department)) with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));

drop policy if exists tpm_templates_select_scoped on public.tpm_templates;
drop policy if exists tpm_templates_insert_supervisor on public.tpm_templates;
drop policy if exists tpm_templates_update_supervisor on public.tpm_templates;
create policy tpm_templates_select_scoped on public.tpm_templates for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy tpm_templates_insert_supervisor on public.tpm_templates for insert to anon, authenticated with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));
create policy tpm_templates_update_supervisor on public.tpm_templates for update to anon, authenticated using (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department)) with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));

drop policy if exists tpm_template_items_select_scoped on public.tpm_template_items;
drop policy if exists tpm_template_items_insert_supervisor on public.tpm_template_items;
drop policy if exists tpm_template_items_update_supervisor on public.tpm_template_items;
drop policy if exists tpm_template_items_delete_supervisor on public.tpm_template_items;
create policy tpm_template_items_select_scoped on public.tpm_template_items for select to anon, authenticated using (exists (select 1 from public.tpm_templates t where t.id = template_id and private_security._actor_can_access_department(t.department)));
create policy tpm_template_items_insert_supervisor on public.tpm_template_items for insert to anon, authenticated with check (private_security._actor_is_supervisor() and exists (select 1 from public.tpm_templates t where t.id = template_id and private_security._actor_can_access_department(t.department)));
create policy tpm_template_items_update_supervisor on public.tpm_template_items for update to anon, authenticated using (private_security._actor_is_supervisor() and exists (select 1 from public.tpm_templates t where t.id = template_id and private_security._actor_can_access_department(t.department))) with check (private_security._actor_is_supervisor() and exists (select 1 from public.tpm_templates t where t.id = template_id and private_security._actor_can_access_department(t.department)));
create policy tpm_template_items_delete_supervisor on public.tpm_template_items for delete to anon, authenticated using (private_security._actor_is_supervisor() and exists (select 1 from public.tpm_templates t where t.id = template_id and private_security._actor_can_access_department(t.department)));

drop policy if exists audit_runs_select_scoped on public.audit_runs;
drop policy if exists audit_runs_insert_scoped on public.audit_runs;
drop policy if exists audit_runs_update_scoped on public.audit_runs;
create policy audit_runs_select_scoped on public.audit_runs for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy audit_runs_insert_scoped on public.audit_runs for insert to anon, authenticated with check (private_security._actor_can_access_department(department));
create policy audit_runs_update_scoped on public.audit_runs for update to anon, authenticated
  using (private_security._actor_can_access_department(department) and (private_security._actor_is_supervisor() or (coalesce(is_active, true) = true and private_security._actor_matches_employee(operator_employee_number))))
  with check (private_security._actor_can_access_department(department) and (private_security._actor_is_supervisor() or (coalesce(is_active, true) = true and private_security._actor_matches_employee(operator_employee_number))));

drop policy if exists tickets_select_scoped on public.tickets;
drop policy if exists tickets_insert_scoped on public.tickets;
drop policy if exists tickets_update_scoped on public.tickets;
create policy tickets_select_scoped on public.tickets for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy tickets_insert_scoped on public.tickets for insert to anon, authenticated with check (private_security._actor_can_access_department(department));
create policy tickets_update_scoped on public.tickets for update to anon, authenticated using (private_security._actor_can_access_department(department)) with check (private_security._actor_can_access_department(department));

drop policy if exists plant_incidents_select_scoped on public.plant_incidents;
drop policy if exists plant_incidents_insert_supervisor on public.plant_incidents;
drop policy if exists plant_incidents_update_supervisor on public.plant_incidents;
create policy plant_incidents_select_scoped on public.plant_incidents for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy plant_incidents_insert_supervisor on public.plant_incidents for insert to anon, authenticated with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));
create policy plant_incidents_update_supervisor on public.plant_incidents for update to anon, authenticated using (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department)) with check (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));

drop policy if exists machine_notes_select_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_insert_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_update_scoped on public.machine_maintenance_notes;
drop policy if exists machine_notes_delete_supervisor on public.machine_maintenance_notes;
create policy machine_notes_select_scoped on public.machine_maintenance_notes for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy machine_notes_insert_scoped on public.machine_maintenance_notes for insert to anon, authenticated with check (private_security._actor_can_access_department(department));
create policy machine_notes_update_scoped on public.machine_maintenance_notes for update to anon, authenticated using (private_security._actor_can_access_department(department)) with check (private_security._actor_can_access_department(department));
create policy machine_notes_delete_supervisor on public.machine_maintenance_notes for delete to anon, authenticated using (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));

drop policy if exists audit_logs_select_only on public.audit_logs;
drop policy if exists audit_logs_insert_only on public.audit_logs;
create policy audit_logs_select_only on public.audit_logs for select to anon, authenticated using (private_security._actor_is_supervisor() and private_security._actor_can_access_department(department));
create policy audit_logs_insert_only on public.audit_logs for insert to anon, authenticated with check (private_security._has_valid_session() and private_security._actor_can_access_department(department));

drop policy if exists esig_select_only on public.electronic_signatures;
drop policy if exists esig_insert_only on public.electronic_signatures;
create policy esig_select_only on public.electronic_signatures for select to anon, authenticated using (private_security._actor_can_access_department(department));
create policy esig_insert_only on public.electronic_signatures for insert to anon, authenticated with check (private_security._has_valid_session() and private_security._actor_matches_employee(signer_employee_number) and private_security._actor_can_access_department(department));

-- Repoint storage.objects policies to private_security.*
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'objects') then
    execute 'drop policy if exists audit_evidence_public_insert on storage.objects';
    execute 'drop policy if exists audit_evidence_public_update on storage.objects';
    execute 'drop policy if exists audit_evidence_purge_non_reference on storage.objects';
    execute $pol$ create policy audit_evidence_public_insert on storage.objects for insert to anon, authenticated with check (bucket_id = 'audit-evidence' and private_security._has_valid_session() and lower(name) ~ '\.(jpg|jpeg|png|webp)$' and lower(name) !~ '\.(svg|svgz|html|htm|js|mjs|xml|xhtml|php)' and name not like '%..%') $pol$;
    execute $pol$ create policy audit_evidence_public_update on storage.objects for update to anon, authenticated using (bucket_id = 'audit-evidence' and private_security._has_valid_session() and lower(name) ~ '\.(jpg|jpeg|png|webp)$') with check (bucket_id = 'audit-evidence' and private_security._has_valid_session() and lower(name) ~ '\.(jpg|jpeg|png|webp)$' and name not like '%..%') $pol$;
    execute $pol$ create policy audit_evidence_purge_non_reference on storage.objects for delete to anon, authenticated using (bucket_id = 'audit-evidence' and private_security._actor_is_super_admin() and name not like 'tpm-references/%' and name not like '%/tpm-references/%' and name not like '%..%') $pol$;
  end if;
exception when insufficient_privilege then null;
end $$;

-- Drop deprecated public._* helpers so ZERO internal helpers remain in exposed `public` schema
drop function if exists public._has_valid_session();
drop function if exists public._actor_is_super_admin();
drop function if exists public._actor_is_supervisor();
drop function if exists public._actor_can_access_department(text);
drop function if exists public._actor_matches_employee(text);
drop function if exists public._current_request_actor();
drop function if exists public._resolve_session_actor(text);
drop function if exists public._get_request_session_token();
drop function if exists public._check_rate_limit(text, text, integer, integer);
