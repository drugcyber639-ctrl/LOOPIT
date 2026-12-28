-- Additive-only shared API rate-limit storage.
-- Creates one isolated table and one expiry index; no application table,
-- user record, RLS policy, or unrelated grant is changed.
-- Apply only after separate review and explicit database-migration approval.
BEGIN;
CREATE TABLE IF NOT EXISTS public.loopit_rate_limit_counters (
  identity_hash bytea NOT NULL,
  scope text NOT NULL,
  window_started_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 1,
  CONSTRAINT loopit_rate_limit_counters_identity_hash_check CHECK (octet_length(identity_hash)=32),
  CONSTRAINT loopit_rate_limit_counters_scope_check CHECK (char_length(scope) BETWEEN 1 AND 160),
  CONSTRAINT loopit_rate_limit_counters_count_check CHECK (request_count>=1),
  CONSTRAINT loopit_rate_limit_counters_window_check CHECK (expires_at>window_started_at),
  CONSTRAINT loopit_rate_limit_counters_pkey PRIMARY KEY (identity_hash,scope)
);
CREATE INDEX IF NOT EXISTS loopit_rate_limit_counters_expires_at_idx
  ON public.loopit_rate_limit_counters (expires_at);
ALTER TABLE public.loopit_rate_limit_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.loopit_rate_limit_counters FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.loopit_rate_limit_counters FROM %I',role_name);
    END IF;
  END LOOP;
END
$$;
COMMIT;
