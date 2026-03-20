-- Drop the old 2-column unique index that conflicts with the new 3-column one.
-- The old index prevented multiple service types per household+member.
DROP INDEX IF EXISTS idx_walmart_connections_household_member;
