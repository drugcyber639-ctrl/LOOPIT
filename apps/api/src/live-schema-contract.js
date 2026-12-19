const REQUIRED_LIVE_COLUMNS = Object.freeze({
  public: Object.freeze({
    users: ["id", "name", "email", "created_at", "auth_user_id"],
    posts: ["id", "author_id", "title", "slug", "body", "published", "created_at"],
    comments: ["id", "post_id", "author_id", "body", "created_at"]
  }),
  loopit_finance: Object.freeze({
    wallets: ["id", "user_id", "account_kind", "asset_code", "available_units", "reserved_units", "created_at", "updated_at"],
    wallet_transactions: ["id", "idempotency_key", "request_hash", "kind", "state", "created_at", "posted_at"],
    wallet_ledger: ["id", "transaction_id", "wallet_id", "bucket", "amount_units", "created_at"],
    gifts: ["id", "sender_user_id", "creator_user_id", "transaction_id", "asset_code", "amount_units", "created_at"],
    creator_earnings: ["id", "creator_user_id", "gift_id", "transaction_id", "asset_code", "amount_units", "created_at"],
    withdrawal_requests: ["id", "user_id", "idempotency_key", "reserve_transaction_id", "settlement_transaction_id", "asset_code", "amount_units", "status", "requested_at", "resolved_at"],
    payment_events: ["id", "provider", "provider_event_id", "payload_hash", "event_type", "status", "transaction_id", "received_at", "processed_at"],
    idempotency_records: ["id", "scope", "idempotency_key", "request_hash", "status", "transaction_id", "response", "created_at", "completed_at"]
  })
});

export async function inspectLiveSchema(queryable) {
  const required = REQUIRED_LIVE_COLUMNS;
  const schemas = Object.keys(required);
  const tableNames = Object.entries(required).flatMap(([schema, tables]) =>
    Object.keys(tables).map((table) => ({ schema, table }))
  );
  const result = await queryable.query(
    `SELECT table_schema, table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = ANY($1::text[])`,
    [schemas]
  );
  const present = new Set(result.rows.map(({ table_schema, table_name, column_name }) =>
    `${table_schema}.${table_name}.${column_name}`
  ));
  const missingTables = [];
  const missingColumns = [];
  for (const { schema, table } of tableNames) {
    const tablePresent = result.rows.some((row) => row.table_schema === schema && row.table_name === table);
    if (!tablePresent) missingTables.push(`${schema}.${table}`);
    for (const column of required[schema][table]) {
      if (!present.has(`${schema}.${table}.${column}`)) {
        missingColumns.push({ schema, table, column });
      }
    }
  }
  return {
    compatible: missingTables.length === 0 && missingColumns.length === 0,
    checkedTables: tableNames.map(({ schema, table }) => `${schema}.${table}`),
    missingTables,
    missingColumns
  };
}

export const LIVE_SCHEMA_REQUIREMENTS = REQUIRED_LIVE_COLUMNS;

export async function assertLiveSchema(queryable) {
  const report = await inspectLiveSchema(queryable);
  if (!report.compatible) {
    const details = [
      ...report.missingTables.map((table) => `missing table ${table}`),
      ...report.missingColumns.map(({ schema, table, column }) => `missing column ${schema}.${table}.${column}`)
    ];
    throw new Error(`Live Supabase schema is incompatible: ${details.join("; ")}`);
  }
  return report;
}
