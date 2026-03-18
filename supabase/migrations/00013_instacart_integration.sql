-- Migration 00013: Instacart Integration
-- Tables: instacart_connections, instacart_exports

-- Create export status enum type
CREATE TYPE instacart_export_status AS ENUM ('pending', 'exported', 'ordered', 'delivered');

-- instacart_connections: OAuth connection per household member
CREATE TABLE instacart_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  oauth_token text,         -- encrypted
  oauth_refresh_token text, -- encrypted
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_instacart_connections_household ON instacart_connections(household_id);
CREATE INDEX idx_instacart_connections_member ON instacart_connections(member_id);
CREATE UNIQUE INDEX idx_instacart_connections_household_member ON instacart_connections(household_id, member_id);

-- instacart_exports: tracks each export to Instacart
CREATE TABLE instacart_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  list_id uuid REFERENCES lists(id) ON DELETE SET NULL,
  meal_plan_date date,
  instacart_order_url text,
  status instacart_export_status NOT NULL DEFAULT 'pending',
  exported_by uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX idx_instacart_exports_household ON instacart_exports(household_id);
CREATE INDEX idx_instacart_exports_list ON instacart_exports(list_id);
CREATE INDEX idx_instacart_exports_exported_by ON instacart_exports(exported_by);

-- RLS policies
ALTER TABLE instacart_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE instacart_exports ENABLE ROW LEVEL SECURITY;

-- instacart_connections: members can see connections in their household
CREATE POLICY "Members can view own household instacart connections"
  ON instacart_connections FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Members can insert own instacart connection"
  ON instacart_connections FOR INSERT
  WITH CHECK (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Members can update own instacart connection"
  ON instacart_connections FOR UPDATE
  USING (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Members can delete own instacart connection"
  ON instacart_connections FOR DELETE
  USING (
    member_id IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

-- instacart_exports: members can see exports in their household
CREATE POLICY "Members can view own household instacart exports"
  ON instacart_exports FOR SELECT
  USING (
    household_id IN (
      SELECT m.household_id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Members can insert instacart exports for own household"
  ON instacart_exports FOR INSERT
  WITH CHECK (
    exported_by IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );

CREATE POLICY "Members can update own instacart exports"
  ON instacart_exports FOR UPDATE
  USING (
    exported_by IN (
      SELECT m.id FROM members m WHERE m.user_id = auth.uid()
    )
  );
