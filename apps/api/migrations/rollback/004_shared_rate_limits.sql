-- Rollback for 004_shared_rate_limits.sql.
-- Removes only LOOPIT's dedicated rate-limit counters and its index.
-- This deletes rate-limit history only; it does not touch application data.
-- DO NOT execute without separate approval.
BEGIN;
DROP TABLE IF EXISTS public.loopit_rate_limit_counters;
COMMIT;
