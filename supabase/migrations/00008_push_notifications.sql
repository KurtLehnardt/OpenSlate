-- Push subscriptions: stores Web Push subscriptions per member per device
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now()
);

create index idx_push_subscriptions_member on public.push_subscriptions(member_id);

-- Notification preferences: per-member settings
create table public.notification_preferences (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members(id) on delete cascade unique,
  event_reminders boolean not null default true,
  event_reminder_minutes integer not null default 15,
  task_digest boolean not null default true,
  task_digest_time time not null default '08:00',
  quiet_hours_start time,
  quiet_hours_end time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_notification_preferences_member on public.notification_preferences(member_id);

create trigger handle_notification_preferences_updated_at
  before update on public.notification_preferences
  for each row execute function public.handle_updated_at();

-- Sent notifications: dedup tracking
create table public.sent_notifications (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  notification_type text not null check (notification_type in ('event_reminder', 'task_digest')),
  sent_at timestamptz not null default now(),
  unique(event_id, member_id, notification_type)
);

-- Add reminder_minutes to events
alter table public.events add column if not exists reminder_minutes integer;

-- RLS
alter table public.push_subscriptions enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.sent_notifications enable row level security;

-- RLS policies for push_subscriptions
create policy "Users can view push subscriptions in their households"
  on public.push_subscriptions for select
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can create push subscriptions in their households"
  on public.push_subscriptions for insert
  with check (household_id in (select public.get_user_household_ids()));

create policy "Members can update push subscriptions in their households"
  on public.push_subscriptions for update
  using (household_id in (select public.get_user_household_ids()));

create policy "Members can delete their own push subscriptions"
  on public.push_subscriptions for delete
  using (household_id in (select public.get_user_household_ids()));

-- RLS policies for notification_preferences
create policy "Users can view notification preferences in their households"
  on public.notification_preferences for select
  using (member_id in (
    select id from public.members
    where household_id in (select public.get_user_household_ids())
  ));

create policy "Members can create their own notification preferences"
  on public.notification_preferences for insert
  with check (member_id in (
    select id from public.members
    where household_id in (select public.get_user_household_ids())
  ));

create policy "Members can update their own notification preferences"
  on public.notification_preferences for update
  using (member_id in (
    select id from public.members
    where household_id in (select public.get_user_household_ids())
  ));

-- RLS policies for sent_notifications
create policy "Users can view sent notifications in their households"
  on public.sent_notifications for select
  using (member_id in (
    select id from public.members
    where household_id in (select public.get_user_household_ids())
  ));

create policy "Service can insert sent notifications"
  on public.sent_notifications for insert
  with check (member_id in (
    select id from public.members
    where household_id in (select public.get_user_household_ids())
  ));
