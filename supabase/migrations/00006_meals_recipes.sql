-- Recipes table
create table public.recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  description text,
  ingredients jsonb not null default '[]',
  instructions jsonb not null default '[]',
  image_url text,
  source text not null default 'manual' check (source in ('manual', 'ai_generated', 'imported')),
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_recipes_household on public.recipes(household_id);

create trigger handle_recipes_updated_at
  before update on public.recipes
  for each row execute function public.handle_updated_at();

-- Meals table
create table public.meals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  date date not null,
  meal_type text not null check (meal_type in ('breakfast', 'lunch', 'dinner', 'snack')),
  title text not null,
  recipe_id uuid references public.recipes(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (household_id, date, meal_type)
);

create index idx_meals_household_date on public.meals(household_id, date);

create trigger handle_meals_updated_at
  before update on public.meals
  for each row execute function public.handle_updated_at();

-- RLS
alter table public.recipes enable row level security;
alter table public.meals enable row level security;

-- RLS policies for recipes
create policy "Users can view recipes in their households"
  on public.recipes for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create recipes in their households"
  on public.recipes for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update recipes in their households"
  on public.recipes for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete recipes"
  on public.recipes for delete
  using (public.is_household_admin(household_id));

-- RLS policies for meals
create policy "Users can view meals in their households"
  on public.meals for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create meals in their households"
  on public.meals for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update meals in their households"
  on public.meals for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete meals"
  on public.meals for delete
  using (public.is_household_admin(household_id));
