-- Device links table
create table public.device_links (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  device_name text not null default 'Unknown Device',
  device_type text, -- 'wall_display', 'mobile', 'tablet', 'desktop'
  pairing_code text unique,
  pairing_code_expires_at timestamptz,
  linked_at timestamptz,
  last_seen_at timestamptz default now(),
  device_token text unique, -- stored in localStorage on the device
  is_active boolean not null default true,
  settings jsonb not null default '{}', -- per-device prefs (default view, sleep schedule)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_device_links_updated_at
  before update on public.device_links
  for each row execute function public.handle_updated_at();

alter table public.device_links enable row level security;

-- RLS: household members can view devices
create policy "Members can view household devices"
  on public.device_links for select
  using (household_id in (select public.get_user_household_ids()));

-- Admins can manage devices
create policy "Admins can manage devices"
  on public.device_links for insert
  with check (public.is_household_admin(household_id));

create policy "Admins can update devices"
  on public.device_links for update
  using (public.is_household_admin(household_id));

create policy "Admins can delete devices"
  on public.device_links for delete
  using (public.is_household_admin(household_id));

-- Anyone can read by pairing code (for the pairing flow)
create policy "Anyone can read by pairing code"
  on public.device_links for select
  using (pairing_code is not null and pairing_code_expires_at > now());
