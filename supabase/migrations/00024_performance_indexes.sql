-- Performance indexes for frequently queried columns
-- These cover the most common query patterns in the app

-- Members: lookup by user_id (every page load does this)
CREATE INDEX IF NOT EXISTS idx_members_user_id ON public.members(user_id);

-- Members: lookup by household_id (household member lists, auth checks)
CREATE INDEX IF NOT EXISTS idx_members_household_id ON public.members(household_id);

-- Events: filter by household + time range (calendar page)
CREATE INDEX IF NOT EXISTS idx_events_household_start ON public.events(household_id, start_time);

-- Events: recurring events lookup
CREATE INDEX IF NOT EXISTS idx_events_household_recurrence ON public.events(household_id)
  WHERE recurrence_rule IS NOT NULL;

-- Synced events: filter by household + time range
CREATE INDEX IF NOT EXISTS idx_synced_events_household_start ON public.synced_events(household_id, start_time);

-- Tasks: filter by household
CREATE INDEX IF NOT EXISTS idx_tasks_household_id ON public.tasks(household_id);

-- Task completions: filter by date range (daily completions check)
CREATE INDEX IF NOT EXISTS idx_task_completions_completed_at ON public.task_completions(completed_at);

-- Task completions: filter by task_id (join with tasks)
CREATE INDEX IF NOT EXISTS idx_task_completions_task_id ON public.task_completions(task_id);

-- Meals: filter by household + date range (meals page)
CREATE INDEX IF NOT EXISTS idx_meals_household_date ON public.meals(household_id, date);

-- Recipes: filter by household
CREATE INDEX IF NOT EXISTS idx_recipes_household_id ON public.recipes(household_id);

-- Lists: filter by household
CREATE INDEX IF NOT EXISTS idx_lists_household_id ON public.lists(household_id);

-- List items: filter by list_id (list detail page, count queries)
CREATE INDEX IF NOT EXISTS idx_list_items_list_id ON public.list_items(list_id);

-- List items: filter by list_id + checked (checked count optimization)
CREATE INDEX IF NOT EXISTS idx_list_items_list_checked ON public.list_items(list_id, checked);

-- Synced calendars: lookup by household + active status
CREATE INDEX IF NOT EXISTS idx_synced_calendars_household ON public.synced_calendars(household_id)
  WHERE is_active = true;
