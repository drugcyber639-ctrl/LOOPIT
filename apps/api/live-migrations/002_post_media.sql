-- Additive only. NOT applied to Supabase: requires owner approval.
-- Access is API-only: RLS on, no client grants. Objects stay in private buckets.
BEGIN;

CREATE TABLE IF NOT EXISTS public.post_media (
  post_id uuid PRIMARY KEY REFERENCES public.posts(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('video','image')),
  bucket text NOT NULL,
  object_path text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bucket, object_path)
);

ALTER TABLE public.post_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.post_media FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.post_media FROM %I', r);
    END IF;
  END LOOP;
END $$;

COMMIT;
