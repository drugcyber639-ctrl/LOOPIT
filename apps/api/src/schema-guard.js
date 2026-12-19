const REQUIRED_COLUMNS = Object.freeze({
  users: ["id", "handle", "display_name", "email", "password_hash", "avatar_url", "bio", "verified", "role", "created_at", "updated_at"],
  wallets: ["user_id", "coin_balance", "earnings_cents", "reserved_earnings_cents", "updated_at"],
  wallet_ledger: ["id", "user_id", "kind", "asset", "amount", "description", "reference_type", "reference_id", "idempotency_key", "created_at"],
  posts: ["id", "author_id", "media_url", "media_type", "caption", "thumbnail_url", "like_count", "comment_count", "view_count", "created_at", "media_upload_id"],
  follows: ["follower_id", "following_id", "created_at"],
  likes: ["user_id", "post_id", "created_at"],
  comments: ["id", "post_id", "author_id", "body", "created_at"],
  conversations: ["id", "created_at"],
  conversation_members: ["conversation_id", "user_id"],
  messages: ["id", "conversation_id", "sender_id", "body", "media_url", "created_at"],
  notifications: ["id", "user_id", "kind", "title", "body", "actor_id", "reference_id", "read_at", "created_at"],
  gifts: ["id", "name", "coin_cost", "animation_url", "active"],
  gift_transactions: ["id", "sender_id", "recipient_id", "gift_id", "quantity", "coin_cost", "live_room_id", "idempotency_key", "created_at"],
  live_rooms: ["id", "host_id", "title", "livekit_room_name", "status", "viewer_count", "started_at", "ended_at"],
  withdrawal_requests: ["id", "user_id", "cents", "status", "payout_destination", "idempotency_key", "created_at", "resolved_at"],
  payment_events: ["id", "provider", "event_id", "payment_id", "user_id", "coin_amount", "currency", "amount_minor", "created_at"],
  media_uploads: ["id", "uploader_id", "storage_key", "public_url", "media_type", "size_bytes", "created_at"],
  push_devices: ["id", "user_id", "push_token", "platform", "created_at", "updated_at"]
});

export class SchemaCompatibilityError extends Error {
  constructor(missingColumns) {
    const details = missingColumns.map(({ table, column }) => `public.${table}.${column}`).join(", ");
    super(`Database schema is incompatible with this API revision. Missing required columns: ${details}`);
    this.name = "SchemaCompatibilityError";
    this.missingColumns = missingColumns;
  }
}

export async function inspectApplicationSchema(queryable) {
  const tables = Object.keys(REQUIRED_COLUMNS);
  const result = await queryable.query(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [tables]
  );

  const existing = new Set(result.rows.map(({ table_name, column_name }) => `${table_name}.${column_name}`));
  const missingColumns = [];

  for (const [table, columns] of Object.entries(REQUIRED_COLUMNS)) {
    for (const column of columns) {
      if (!existing.has(`${table}.${column}`)) missingColumns.push({ table, column });
    }
  }

  return {
    compatible: missingColumns.length === 0,
    checkedTables: tables,
    missingColumns
  };
}

export async function assertApplicationSchema(queryable) {
  const report = await inspectApplicationSchema(queryable);
  if (!report.compatible) throw new SchemaCompatibilityError(report.missingColumns);
  return report;
}
