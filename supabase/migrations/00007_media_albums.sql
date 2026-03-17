-- Albums table
create table public.albums (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  is_screensaver boolean not null default false,
  created_at timestamptz not null default now()
);

create index idx_albums_household on public.albums(household_id);

-- Media table
create table public.media (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  type text not null check (type in ('photo', 'video')),
  storage_path text not null,
  thumbnail_path text,
  duration_seconds integer,
  file_size_bytes integer not null,
  album_id uuid references public.albums(id) on delete set null,
  uploaded_by uuid references public.members(id) on delete set null,
  created_at timestamptz not null default now()
);

create index idx_media_household on public.media(household_id);
create index idx_media_album on public.media(album_id);

-- RLS
alter table public.albums enable row level security;
alter table public.media enable row level security;

-- RLS policies for albums
create policy "Users can view albums in their households"
  on public.albums for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create albums in their households"
  on public.albums for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update albums in their households"
  on public.albums for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete albums"
  on public.albums for delete
  using (public.is_household_admin(household_id));

-- RLS policies for media
create policy "Users can view media in their households"
  on public.media for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create media in their households"
  on public.media for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update media in their households"
  on public.media for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete media"
  on public.media for delete
  using (public.is_household_admin(household_id));
