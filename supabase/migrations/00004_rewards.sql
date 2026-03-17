-- Rewards table
create table public.rewards (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  description text,
  star_cost integer not null default 1,
  image_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_rewards_updated_at
  before update on public.rewards
  for each row execute function public.handle_updated_at();

alter table public.rewards enable row level security;

-- Reward redemptions table
create table public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  reward_id uuid not null references public.rewards(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  stars_spent integer not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  approved_by uuid references public.members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger handle_redemptions_updated_at
  before update on public.reward_redemptions
  for each row execute function public.handle_updated_at();

alter table public.reward_redemptions enable row level security;

-- RLS policies for rewards
create policy "Users can view rewards in their households"
  on public.rewards for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can manage rewards"
  on public.rewards for insert
  with check (public.is_household_admin(household_id));

create policy "Admins can update rewards"
  on public.rewards for update
  using (public.is_household_admin(household_id));

create policy "Admins can delete rewards"
  on public.rewards for delete
  using (public.is_household_admin(household_id));

-- RLS policies for redemptions
create policy "Users can view redemptions in their households"
  on public.reward_redemptions for select
  using (
    reward_id in (
      select id from public.rewards
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Members can create redemptions"
  on public.reward_redemptions for insert
  with check (
    reward_id in (
      select id from public.rewards
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Admins can update redemptions"
  on public.reward_redemptions for update
  using (
    reward_id in (
      select id from public.rewards
      where household_id in (select public.get_user_household_ids())
      and public.is_household_admin(household_id)
    )
  );
