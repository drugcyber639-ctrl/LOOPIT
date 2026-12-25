-- LOOPIT uses its existing Express API and server-side PostgreSQL connection
-- for application access. Do not expose these tables directly to browser/mobile
-- clients through the Supabase Data API.

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'users',
    'wallets',
    'wallet_ledger',
    'posts',
    'follows',
    'likes',
    'comments',
    'conversations',
    'conversation_members',
    'messages',
    'notifications',
    'gifts',
    'gift_transactions',
    'live_rooms',
    'withdrawal_requests',
    'payment_events',
    'media_uploads',
    'push_devices'
  ]
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', table_name);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', table_name);
    END IF;
  END LOOP;
END;
$$;
