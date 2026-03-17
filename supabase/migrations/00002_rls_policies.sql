-- Enable RLS on all tables
alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.events enable row level security;
alter table public.tasks enable row level security;
alter table public.task_completions enable row level security;
alter table public.lists enable row level security;
alter table public.list_items enable row level security;
alter table public.household_invites enable row level security;

-- Helper: get household IDs for current user
create or replace function public.get_user_household_ids()
returns setof uuid as $$
  select household_id from public.members where user_id = auth.uid();
$$ language sql security definer stable;

-- Helper: check if user is admin of a household
create or replace function public.is_household_admin(h_id uuid)
returns boolean as $$
  select exists(
    select 1 from public.members
    where user_id = auth.uid()
    and household_id = h_id
    and role = 'admin'
  );
$$ language sql security definer stable;

-- HOUSEHOLDS
create policy "Users can view their households"
  on public.households for select
  using (id in (select public.get_user_household_ids()));

create policy "Authenticated users can create households"
  on public.households for insert
  with check (auth.uid() is not null);

create policy "Admins can update their households"
  on public.households for update
  using (public.is_household_admin(id));

create policy "Admins can delete their households"
  on public.households for delete
  using (public.is_household_admin(id));

-- MEMBERS
create policy "Users can view members in their households"
  on public.members for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can insert members"
  on public.members for insert
  with check (
    public.is_household_admin(household_id)
    or (
      -- Allow self-insert when creating a household (no admin exists yet)
      user_id = auth.uid()
      and not exists(select 1 from public.members where household_id = members.household_id)
    )
  );

create policy "Admins can update members"
  on public.members for update
  using (public.is_household_admin(household_id));

create policy "Admins can delete members"
  on public.members for delete
  using (public.is_household_admin(household_id));

-- EVENTS
create policy "Users can view events in their households"
  on public.events for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create events in their households"
  on public.events for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update events in their households"
  on public.events for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete events"
  on public.events for delete
  using (public.is_household_admin(household_id));

-- TASKS
create policy "Users can view tasks in their households"
  on public.tasks for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create tasks"
  on public.tasks for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update tasks"
  on public.tasks for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete tasks"
  on public.tasks for delete
  using (public.is_household_admin(household_id));

-- TASK COMPLETIONS
create policy "Users can view completions in their households"
  on public.task_completions for select
  using (
    task_id in (
      select id from public.tasks
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Members can create completions"
  on public.task_completions for insert
  with check (
    task_id in (
      select id from public.tasks
      where household_id in (select public.get_user_household_ids())
    )
  );

-- LISTS
create policy "Users can view lists in their households"
  on public.lists for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create lists"
  on public.lists for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update lists"
  on public.lists for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Admins can delete lists"
  on public.lists for delete
  using (public.is_household_admin(household_id));

-- LIST ITEMS
create policy "Users can view list items"
  on public.list_items for select
  using (
    list_id in (
      select id from public.lists
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Members can manage list items"
  on public.list_items for insert
  with check (
    list_id in (
      select id from public.lists
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Members can update list items"
  on public.list_items for update
  using (
    list_id in (
      select id from public.lists
      where household_id in (select public.get_user_household_ids())
    )
  );

create policy "Members can delete list items"
  on public.list_items for delete
  using (
    list_id in (
      select id from public.lists
      where household_id in (select public.get_user_household_ids())
    )
  );

-- HOUSEHOLD INVITES
create policy "Admins can view invites for their households"
  on public.household_invites for select
  using (public.is_household_admin(household_id));

create policy "Admins can create invites"
  on public.household_invites for insert
  with check (public.is_household_admin(household_id));

create policy "Admins can update invites"
  on public.household_invites for update
  using (public.is_household_admin(household_id));

-- Allow anyone to read invite by token (for acceptance flow)
create policy "Anyone can read invite by token"
  on public.household_invites for select
  using (true);
