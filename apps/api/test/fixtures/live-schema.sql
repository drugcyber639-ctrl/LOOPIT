CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
DROP TABLE IF EXISTS public.comments, public.posts, public.users CASCADE;
DROP SCHEMA IF EXISTS loopit_finance CASCADE;
CREATE SCHEMA loopit_finance;

CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  auth_user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT
);
CREATE TABLE public.posts (
  id uuid PRIMARY KEY,
  author_id uuid NOT NULL REFERENCES public.users(id),
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  body text NOT NULL,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.comments (
  id uuid PRIMARY KEY,
  post_id uuid NOT NULL REFERENCES public.posts(id),
  author_id uuid NOT NULL REFERENCES public.users(id),
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE loopit_finance.wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id),
  account_kind text NOT NULL, asset_code text NOT NULL, available_units bigint NOT NULL DEFAULT 0,
  reserved_units bigint NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE loopit_finance.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), idempotency_key text NOT NULL UNIQUE,
  request_hash bytea NOT NULL, kind text NOT NULL, state text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(), posted_at timestamptz
);
CREATE TABLE loopit_finance.wallet_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, transaction_id uuid NOT NULL REFERENCES loopit_finance.wallet_transactions(id),
  wallet_id uuid NOT NULL REFERENCES loopit_finance.wallets(id), bucket text NOT NULL, amount_units bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(transaction_id,wallet_id,bucket)
);
CREATE TABLE loopit_finance.gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), sender_user_id uuid NOT NULL REFERENCES public.users(id),
  creator_user_id uuid NOT NULL REFERENCES public.users(id), transaction_id uuid NOT NULL UNIQUE REFERENCES loopit_finance.wallet_transactions(id),
  asset_code text NOT NULL, amount_units bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE loopit_finance.creator_earnings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), creator_user_id uuid NOT NULL REFERENCES public.users(id),
  gift_id uuid NOT NULL UNIQUE REFERENCES loopit_finance.gifts(id), transaction_id uuid NOT NULL REFERENCES loopit_finance.wallet_transactions(id),
  asset_code text NOT NULL, amount_units bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE loopit_finance.withdrawal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users(id),
  idempotency_key text NOT NULL UNIQUE, reserve_transaction_id uuid NOT NULL UNIQUE REFERENCES loopit_finance.wallet_transactions(id),
  settlement_transaction_id uuid UNIQUE REFERENCES loopit_finance.wallet_transactions(id), asset_code text NOT NULL,
  amount_units bigint NOT NULL, status text NOT NULL DEFAULT 'pending', requested_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE TABLE loopit_finance.payment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider text NOT NULL, provider_event_id text NOT NULL,
  payload_hash bytea NOT NULL, event_type text NOT NULL, status text NOT NULL DEFAULT 'received',
  transaction_id uuid UNIQUE REFERENCES loopit_finance.wallet_transactions(id), received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz, UNIQUE(provider,provider_event_id)
);
CREATE TABLE loopit_finance.idempotency_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, idempotency_key text NOT NULL,
  request_hash bytea NOT NULL, status text NOT NULL DEFAULT 'pending',
  transaction_id uuid REFERENCES loopit_finance.wallet_transactions(id), response jsonb,
  created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz, UNIQUE(scope,idempotency_key)
);
