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
  const [constraintResult, indexResult] = await Promise.all([
    queryable.query(
      `SELECT n.nspname AS table_schema,t.relname AS table_name,
              CASE c.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'u' THEN 'UNIQUE' WHEN 'f' THEN 'FOREIGN KEY' END AS constraint_type,
              a.attname AS column_name,fn.nspname AS foreign_schema,
              ft.relname AS foreign_table,fa.attname AS foreign_column
       FROM pg_constraint c
       JOIN pg_class t ON t.oid=c.conrelid
       JOIN pg_namespace n ON n.oid=t.relnamespace
       LEFT JOIN LATERAL unnest(c.conkey) WITH ORDINALITY AS ck(attnum,ord) ON true
       LEFT JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=ck.attnum
       LEFT JOIN pg_class ft ON ft.oid=c.confrelid
       LEFT JOIN pg_namespace fn ON fn.oid=ft.relnamespace
       LEFT JOIN LATERAL unnest(c.confkey) WITH ORDINALITY AS fk(attnum,ord) ON fk.ord=ck.ord
       LEFT JOIN pg_attribute fa ON fa.attrelid=ft.oid AND fa.attnum=fk.attnum
       WHERE n.nspname='public' AND t.relname = ANY($1::text[])
         AND c.contype IN ('p','u','f')`,
      [["users", "posts", "comments"]]
    ),
    queryable.query(
      `SELECT schemaname,tablename,indexdef
       FROM pg_indexes
       WHERE schemaname='public' AND tablename = ANY($1::text[])`,
      [["users", "posts", "comments"]]
    )
  ]);

  const uniqueKeys = new Set();
  for (const row of constraintResult.rows) {
    if (row.constraint_type === "UNIQUE" || row.constraint_type === "PRIMARY KEY") {
      uniqueKeys.add(`${row.table_schema}.${row.table_name}(${row.column_name})`);
    }
  }
  for (const row of indexResult.rows) {
    if (/CREATE UNIQUE INDEX/i.test(row.indexdef)) {
      const columns = row.indexdef.match(/\(([^)]+)\)/)?.[1] || "";
      for (const column of columns.split(",").map((part) => part.trim().replace(/"/g, ""))) {
        uniqueKeys.add(`${row.schemaname}.${row.tablename}(${column})`);
      }
    }
  }

  const foreignKeys = new Set(constraintResult.rows
    .filter((row) => row.constraint_type === "FOREIGN KEY")
    .map((row) => `${row.table_schema}.${row.table_name}(${row.column_name})->${row.foreign_schema}.${row.foreign_table}(${row.foreign_column})`));

  const requiredUniqueKeys = [
    "public.users(id)",
    "public.users(email)",
    "public.users(auth_user_id)",
    "public.posts(id)",
    "public.posts(slug)",
    "public.comments(id)"
  ];
  const requiredForeignKeys = [
    "public.users(auth_user_id)->auth.users(id)",
    "public.posts(author_id)->public.users(id)",
    "public.comments(post_id)->public.posts(id)",
    "public.comments(author_id)->public.users(id)"
  ];
  const missingConstraints = [
    ...requiredUniqueKeys.filter((key) => !uniqueKeys.has(key)).map((key) => ({ type: "UNIQUE", key })),
    ...requiredForeignKeys.filter((key) => !foreignKeys.has(key)).map((key) => ({ type: "FOREIGN KEY", key }))
  ];

  return {
    compatible: missingTables.length === 0 && missingColumns.length === 0 && missingConstraints.length === 0,
    checkedTables: tableNames.map(({ schema, table }) => `${schema}.${table}`),
    missingTables,
    missingColumns,
    missingConstraints
  };
}

export const LIVE_SCHEMA_REQUIREMENTS = REQUIRED_LIVE_COLUMNS;

export async function assertLiveSchema(queryable) {
  const report = await inspectLiveSchema(queryable);
  // Finance tables are inventoried but intentionally not required by this
  // read-only Auth/feed/comment API mode. No finance routes are enabled.
  const missingTables = report.missingTables.filter((table) => table.startsWith("public."));
  const missingColumns = report.missingColumns.filter(({ schema }) => schema === "public");
  const missingConstraints = report.missingConstraints;
  const accessResult = await queryable.query(
    `SELECT c.relname AS table_name,c.relrowsecurity,r.rolbypassrls,
            has_schema_privilege(current_user,'public','USAGE') AS schema_usage,
            has_table_privilege(current_user,c.oid,'SELECT') AS can_select,
            has_table_privilege(current_user,c.oid,'INSERT') AS can_insert
     FROM pg_class c
     JOIN pg_namespace n ON n.oid=c.relnamespace
     JOIN pg_roles r ON r.rolname=current_user
     WHERE n.nspname='public' AND c.relname = ANY($1::text[])`,
    [["users", "posts", "comments"]]
  );
  const missingAccess = [];
  for (const table of ["users", "posts", "comments"]) {
    const access = accessResult.rows.find((row) => row.table_name === table);
    if (!access) {
      missingAccess.push(`missing database access metadata for public.${table}`);
      continue;
    }
    if (!access.schema_usage) missingAccess.push("missing USAGE on public schema");
    if (!access.can_select) missingAccess.push(`missing SELECT on public.${table}`);
    if (["users", "comments"].includes(table) && !access.can_insert) {
      missingAccess.push(`missing INSERT on public.${table}`);
    }
    if (access.relrowsecurity && !access.rolbypassrls) {
      missingAccess.push(`RLS is enabled on public.${table}; this API mode requires a server database role with BYPASSRLS`);
    }
  }
  if (missingTables.length || missingColumns.length || missingConstraints.length || missingAccess.length) {
    const details = [
      ...missingTables.map((table) => `missing table ${table}`),
      ...missingColumns.map(({ schema, table, column }) => `missing column ${schema}.${table}.${column}`),
      ...missingConstraints.map(({ type, key }) => `missing ${type} constraint ${key}`),
      ...missingAccess
    ];
    throw new Error(`Live Supabase API schema is incompatible: ${details.join("; ")}`);
  }
  return {
    ...report,
    compatible: true,
    checkedTables: report.checkedTables.filter((table) => table.startsWith("public."))
  };
}
