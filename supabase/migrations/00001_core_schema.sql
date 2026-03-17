-- Enable UUID extension
create extension if not exists "pgcrypto";

-- Updated at trigger function
create or replace function public.handle_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- Households
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'America/Denver',
  location_zip text,
  location_name text,
  sleep_start time,
  sleep_end time,
  parental_lock_pin_hash text,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_households_updated_at
  before update on public.households
  for each row execute function public.handle_updated_at();

-- Members
create table public.members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  name text not null,
  email text,
  role text not null default 'member' check (role in ('admin', 'member', 'child')),
  color text not null,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index members_household_user_idx on public.members(household_id, user_id) where user_id is not null;

create trigger handle_members_updated_at
  before update on public.members
  for each row execute function public.handle_updated_at();

-- Events
create table public.events (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_id uuid references public.members(id) on delete set null,
  title text not null,
  description text,
  start_time timestamptz not null,
  end_time timestamptz,
  all_day boolean not null default false,
  location text,
  color_override text,
  recurrence_rule text,
  recurrence_parent_id uuid references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_events_updated_at
  before update on public.events
  for each row execute function public.handle_updated_at();

-- Tasks
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  assigned_member_id uuid references public.members(id) on delete set null,
  title text not null,
  description text,
  category text,
  recurrence text,
  star_value integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_tasks_updated_at
  before update on public.tasks
  for each row execute function public.handle_updated_at();

-- Task Completions
create table public.task_completions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  completed_at timestamptz not null default now(),
  stars_earned integer not null default 0
);

-- Lists
create table public.lists (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  is_default boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_lists_updated_at
  before update on public.lists
  for each row execute function public.handle_updated_at();

-- List Items
create table public.list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists(id) on delete cascade,
  text text not null,
  checked boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- Household Invites
create table public.household_invites (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  email text not null,
  token text not null unique,
  role text not null default 'member' check (role in ('admin', 'member', 'child')),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_by uuid not null references public.members(id) on delete cascade,
  created_at timestamptz not null default now()
);
