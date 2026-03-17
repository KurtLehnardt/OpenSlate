-- Seed data for development (run with service role, bypasses RLS)
-- Note: In real usage, auth.users would be created through Supabase Auth
-- This seed creates the household and member data only

insert into public.households (id, name, timezone, location_zip, location_name)
values ('00000000-0000-0000-0000-000000000001', 'The Johnsons', 'America/Denver', '84103', 'Salt Lake City, UT');

-- Members (user_id left null since these are seed entries without auth users)
insert into public.members (id, household_id, name, email, role, color) values
  ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000001', 'Dad', 'dad@example.com', 'admin', '#3B82F6'),
  ('00000000-0000-0000-0000-000000000012', '00000000-0000-0000-0000-000000000001', 'Mom', 'mom@example.com', 'admin', '#EC4899'),
  ('00000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-000000000001', 'Kid', 'kid@example.com', 'child', '#22C55E');

-- Sample events
insert into public.events (household_id, member_id, title, start_time, end_time) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000011', 'Team Meeting', now() + interval '1 day', now() + interval '1 day 1 hour'),
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000012', 'Yoga Class', now() + interval '2 days', now() + interval '2 days 1 hour');

-- Sample tasks
insert into public.tasks (household_id, assigned_member_id, title, category, recurrence) values
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000013', 'Make bed', 'morning routine', 'daily'),
  ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000013', 'Do homework', 'after school', 'weekdays'),
  ('00000000-0000-0000-0000-000000000001', null, 'Take out trash', 'chores', 'weekly');

-- Default grocery list
insert into public.lists (id, household_id, name, is_default) values
  ('00000000-0000-0000-0000-000000000021', '00000000-0000-0000-0000-000000000001', 'Grocery List', true);

insert into public.list_items (list_id, text, sort_order) values
  ('00000000-0000-0000-0000-000000000021', 'Milk', 0),
  ('00000000-0000-0000-0000-000000000021', 'Eggs', 1),
  ('00000000-0000-0000-0000-000000000021', 'Bread', 2);
