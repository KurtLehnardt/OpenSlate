-- Magic Import: tables for PDF/photo/email import pipeline

-- imports: tracks each import job
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  uploaded_by uuid references public.members(id) on delete set null,
  source text not null check (source in ('pdf', 'photo', 'email')),
  storage_path text,
  original_filename text,
  status text not null default 'pending' check (status in ('pending', 'processing', 'ready', 'completed', 'failed')),
  error_message text,
  extracted_data jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_imports_household on public.imports(household_id);
create index idx_imports_status on public.imports(status);

create trigger handle_imports_updated_at
  before update on public.imports
  for each row execute function public.handle_updated_at();

-- import_items: individual extracted items from an import
create table public.import_items (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.imports(id) on delete cascade,
  item_type text not null check (item_type in ('event', 'task', 'list_item')),
  data jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'discarded', 'edited')),
  target_id uuid,
  created_at timestamptz not null default now()
);

create index idx_import_items_import on public.import_items(import_id);

-- email_forwarding: household email forwarding addresses
create table public.email_forwarding (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade unique,
  forwarding_address text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index idx_email_forwarding_household on public.email_forwarding(household_id);

-- RLS
alter table public.imports enable row level security;
alter table public.import_items enable row level security;
alter table public.email_forwarding enable row level security;

-- RLS policies for imports
create policy "Users can view imports in their households"
  on public.imports for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create imports in their households"
  on public.imports for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update imports in their households"
  on public.imports for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can delete imports in their households"
  on public.imports for delete
  using (household_id in (select public.get_user_household_ids()));

-- RLS policies for import_items
create policy "Users can view import items in their households"
  on public.import_items for select
  using (import_id in (
    select id from public.imports
    where household_id in (select public.get_user_household_ids())
  ));

create policy "Members can create import items in their households"
  on public.import_items for insert
  with check (import_id in (
    select id from public.imports
    where household_id in (select public.get_user_household_ids())
  ));

create policy "Members can update import items in their households"
  on public.import_items for update
  using (import_id in (
    select id from public.imports
    where household_id in (select public.get_user_household_ids())
  ));

-- RLS policies for email_forwarding
create policy "Users can view email forwarding in their households"
  on public.email_forwarding for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create email forwarding in their households"
  on public.email_forwarding for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update email forwarding in their households"
  on public.email_forwarding for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can delete email forwarding in their households"
  on public.email_forwarding for delete
  using (household_id in (select public.get_user_household_ids()));
