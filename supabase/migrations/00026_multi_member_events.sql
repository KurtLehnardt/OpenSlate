-- Junction table for multi-member event assignment
CREATE TABLE event_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE(event_id, member_id)
);

CREATE INDEX idx_event_members_event ON event_members(event_id);
CREATE INDEX idx_event_members_member ON event_members(member_id);

ALTER TABLE event_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Household members can manage event_members"
  ON event_members FOR ALL
  USING (
    event_id IN (
      SELECT id FROM events WHERE household_id IN (SELECT get_user_household_ids())
    )
  );

-- Also for tasks
CREATE TABLE task_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now(),
  UNIQUE(task_id, member_id)
);

CREATE INDEX idx_task_members_task ON task_members(task_id);
CREATE INDEX idx_task_members_member ON task_members(member_id);

ALTER TABLE task_members ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Household members can manage task_members"
  ON task_members FOR ALL
  USING (
    task_id IN (
      SELECT id FROM tasks WHERE household_id IN (SELECT get_user_household_ids())
    )
  );
