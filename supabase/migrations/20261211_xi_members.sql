-- XI Group members system: units, members (with progress), a change log and role passcodes.
-- Everything is private: RLS is on with no policies, so only the xi-members Edge Function
-- (service role) can read or write. Leaders reach it with a passcode, parents with their child's link.

create table if not exists xi_units (
  key text primary key,
  name_ar text not null,
  group_label text not null,                    -- what a small group is called: سداسي، طليعة، رهط…
  groups jsonb not null default '[]'::jsonb,    -- [{ "name": "سداسي ابيض", "color": "#ffffff" }]
  stages jsonb not null default '[]'::jsonb,    -- [{ "key": "promise", "ar": "الوعد" }] in order
  move_age_months int,                          -- age at which a member moves up (cubs: 128 = 10y8m)
  next_unit text references xi_units(key),
  sort int not null default 0
);

create table if not exists xi_members (
  id uuid primary key default gen_random_uuid(),
  unit text not null references xi_units(key),
  group_name text,
  rank text,
  full_name text not null,
  birth_date date,
  national_id text,
  blood_type text,
  address text,
  mobile text,
  school text,
  email text,
  health_notes text,
  joined_on date,
  landline text,
  father_name text, father_job text, father_mobile text,
  mother_name text, mother_job text, mother_mobile text,
  has_scarf boolean not null default false,
  has_shirt boolean not null default false,
  badges int not null default 0,
  progress jsonb not null default '{}'::jsonb,  -- { "cubs.promise": { "state": "done"|"doing", "date": "2026-11-20" } }
  notes text,
  status text not null default 'active' check (status in ('active', 'archived')),
  parent_token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  parent_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists xi_members_unit_idx on xi_members (unit, status);

create table if not exists xi_member_events (
  id bigserial primary key,
  member_id uuid not null references xi_members(id) on delete cascade,
  at timestamptz not null default now(),
  actor text not null,                          -- passcode label (e.g. "قادة الأشبال") or "ولي الأمر"
  action text not null,                         -- created, edited, progress, moved, archived, restored, parent_update
  details jsonb not null default '{}'::jsonb
);
create index if not exists xi_member_events_member_idx on xi_member_events (member_id, at desc);

create table if not exists xi_access (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  role text not null check (role in ('admin', 'unit')),
  unit text references xi_units(key),
  salt text not null,
  hash text not null,
  iterations int not null,
  active boolean not null default true,
  check (role = 'admin' or unit is not null)
);

create table if not exists xi_auth_fails (
  id bigserial primary key,
  ip_hash text not null,
  at timestamptz not null default now()
);
create index if not exists xi_auth_fails_idx on xi_auth_fails (ip_hash, at);

alter table xi_units enable row level security;
alter table xi_members enable row level security;
alter table xi_member_events enable row level security;
alter table xi_access enable row level security;
alter table xi_auth_fails enable row level security;
