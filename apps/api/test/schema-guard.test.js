import test from "node:test";
import assert from "node:assert/strict";
import {
  assertApplicationSchema,
  inspectApplicationSchema,
  SchemaCompatibilityError
} from "../src/schema-guard.js";

function completeSchemaRows() {
  const columns = {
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
  };
  return Object.entries(columns).flatMap(([table_name, names]) => names.map((column_name) => ({ table_name, column_name })));
}

test("schema inspection reports compatible repository schema without writes", async () => {
  let calls = 0;
  const queryable = {
    async query(sql, values) {
      calls += 1;
      assert.match(sql, /information_schema\.columns/);
      assert.deepEqual(values, [Object.keys(Object.fromEntries(completeSchemaRows().map((row) => [row.table_name, true])))]);
      return { rows: completeSchemaRows() };
    }
  };

  const report = await inspectApplicationSchema(queryable);
  assert.equal(report.compatible, true);
  assert.equal(report.missingColumns.length, 0);
  assert.equal(calls, 1);
});

test("schema guard fails closed and identifies missing live-schema columns", async () => {
  const rows = completeSchemaRows().filter((row) => !(row.table_name === "users" && row.column_name === "handle"));
  const queryable = { async query() { return { rows }; } };

  await assert.rejects(
    () => assertApplicationSchema(queryable),
    (error) => {
      assert.ok(error instanceof SchemaCompatibilityError);
      assert.deepEqual(error.missingColumns, [{ table: "users", column: "handle" }]);
      assert.match(error.message, /public\.users\.handle/);
      return true;
    }
  );
});

test("schema guard rejects the currently documented minimal live Supabase profile shape", async () => {
  const rows = [
    { table_name: "users", column_name: "id" },
    { table_name: "users", column_name: "name" },
    { table_name: "users", column_name: "email" },
    { table_name: "users", column_name: "created_at" },
    { table_name: "users", column_name: "auth_user_id" }
  ];
  const queryable = { async query() { return { rows }; } };

  const report = await inspectApplicationSchema(queryable);
  assert.equal(report.compatible, false);
  assert.ok(report.missingColumns.some(({ table, column }) => table === "users" && column === "handle"));
  assert.ok(report.missingColumns.some(({ table }) => table === "wallets"));
});
