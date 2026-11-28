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
