ALTER TABLE wallets
  ADD COLUMN IF NOT EXISTS reserved_earnings_cents BIGINT NOT NULL DEFAULT 0;

ALTER TABLE wallet_ledger
  ADD COLUMN IF NOT EXISTS asset TEXT NOT NULL DEFAULT 'coins',
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_ledger_user_idempotency_idx
  ON wallet_ledger (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE gift_transactions
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS gift_transactions_sender_idempotency_idx
  ON gift_transactions (sender_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE withdrawal_requests
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS withdrawal_requests_user_idempotency_idx
  ON withdrawal_requests (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payment_id TEXT,
  user_id UUID NOT NULL REFERENCES users(id),
  coin_amount BIGINT NOT NULL CHECK (coin_amount > 0),
  currency TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, event_id)
);

ALTER TABLE payment_events
  ADD COLUMN IF NOT EXISTS payment_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS payment_events_provider_payment_idx
  ON payment_events (provider, payment_id)
  WHERE payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS media_uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  uploader_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL UNIQUE,
  public_url TEXT NOT NULL UNIQUE,
  media_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  push_token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('ios','android')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE posts
  ADD COLUMN IF NOT EXISTS media_upload_id UUID REFERENCES media_uploads(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS media_uploads_owner_created_idx
  ON media_uploads (uploader_id, created_at);

CREATE INDEX IF NOT EXISTS conversation_members_user_conversation_idx
  ON conversation_members (user_id, conversation_id);

CREATE INDEX IF NOT EXISTS messages_conversation_created_idx
  ON messages (conversation_id, created_at);

CREATE INDEX IF NOT EXISTS push_devices_user_idx
  ON push_devices (user_id);
