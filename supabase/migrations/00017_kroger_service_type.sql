-- Add service_type column to walmart_connections
ALTER TABLE public.walmart_connections ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'walmart';

-- Create index on service_type
CREATE INDEX IF NOT EXISTS idx_walmart_connections_service ON public.walmart_connections(service_type);

-- Create unique index on (household_id, member_id, service_type) for upserts
CREATE UNIQUE INDEX IF NOT EXISTS idx_walmart_connections_household_member_service
  ON public.walmart_connections(household_id, member_id, service_type);
