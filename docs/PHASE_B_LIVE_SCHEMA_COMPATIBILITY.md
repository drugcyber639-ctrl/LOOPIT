# Phase B — Live database compatibility assessment

**Scope:** read-only assessment of Supabase project `ddotwfribqyhoapebkxv` on 2026-12-19. No SQL was written. This is an implementation contract, not a migration authorization.

## Verified live shape

### `public.users`
Columns: `id uuid PK` (no default), `name text NOT NULL`, `email text NOT NULL UNIQUE`, `created_at timestamptz NOT NULL DEFAULT now()`, `auth_user_id uuid NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT`. Seven rows exist; all seven currently have `auth_user_id IS NULL`. The API must generate a UUID explicitly for new profile IDs. There is no handle, display_name, password_hash, avatar_url, bio, verified, role, or updated_at. Do not infer identity ownership from email.

### `public.posts`
Columns: `id uuid PK` (no default), `author_id uuid NOT NULL REFERENCES public.users(id)`, `title text NOT NULL`, `slug text NOT NULL UNIQUE`, `body text NOT NULL`, `published boolean NOT NULL DEFAULT false`, `created_at timestamptz NOT NULL DEFAULT now()`. There are nine rows. No media_url, media_type, caption, thumbnail_url, like_count, comment_count, view_count, or media_upload_id.

### `public.comments`
Columns: `id uuid PK` (no default), `post_id uuid NOT NULL REFERENCES public.posts(id)`, `author_id uuid NOT NULL REFERENCES public.users(id)`, `body text NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`. There are fourteen rows. This is the closest table match to the legacy API comment shape.

### `public` tables not present in the live catalog
No live public `wallets`, `wallet_ledger`, `follows`, `likes`, `conversations`, `conversation_members`, `messages`, `notifications`, `gifts` (catalog), `gift_transactions`, `live_rooms`, `withdrawal_requests`, `payment_events`, `media_uploads`, or `push_devices` were present in the inspected public schema. The two repository SQL migrations describe a different historical database and must not be replayed to create these structures in production.

### `loopit_finance`
All inspected finance tables have RLS enabled and currently contain zero rows.

- `wallets`: `id uuid PK`, nullable `user_id uuid FK public.users(id)`, `account_kind` constrained to `user|platform`, `asset_code` constrained to uppercase code syntax, `available_units bigint >= 0`, `reserved_units bigint >= 0`, timestamps. Partial unique index `(user_id, asset_code) WHERE account_kind='user'`. This is a multi-asset account model, not one coin/cents wallet per user.
- `wallet_transactions`: UUID PK, globally unique `idempotency_key`, `request_hash bytea`, constrained `kind` and `state` (pending/posted/reversed), created/posted timestamps.
- `wallet_ledger`: identity bigint PK, FK `transaction_id` and `wallet_id`, `bucket` constrained to available/reserved, nonzero `amount_units bigint`, created timestamp; unique `(transaction_id,wallet_id,bucket)`. No `user_id`, `kind`, `asset`, `amount`, `description`, `reference_type`, `reference_id`, or API-style idempotency column.
- `gifts`: transaction records with sender/creator user IDs, transaction ID, asset_code, amount_units and timestamp; it is not the API's gift catalog (`name,coin_cost,animation_url,active`).
- `creator_earnings`: creator_user_id, gift_id, transaction_id, asset_code, amount_units, created_at.
- `withdrawal_requests`: user_id, idempotency_key, reserve_transaction_id (required unique FK), optional settlement_transaction_id, asset_code, amount_units, status, requested_at, resolved_at. No cents or payout_destination.
- `payment_events`: provider, provider_event_id, payload_hash, event_type, status, optional transaction_id, received/processed timestamps. No API `event_id,payment_id,user_id,coin_amount,currency,amount_minor`.
- `idempotency_records`: scope, idempotency_key, request_hash, status, optional transaction_id/response, timestamps.

Finance uniqueness includes provider+provider_event_id, transaction idempotency key, wallet user+asset partial uniqueness, and transaction/wallet/bucket ledger uniqueness. Do not bypass the transaction/ledger model with direct balance updates.

## API incompatibility inventory

The following inventory is from `apps/api/src/server.js`, `apps/api/src/auth.js`, and the historical migrations. All references below are incompatible with the verified live catalog unless explicitly marked partial.

| API area / query assumptions | Actual incompatibility | Required disposition |
|---|---|---|
| Register/login: users.handle, display_name, password_hash, avatar_url, bio, verified, role; insert wallet | Those profile/auth columns and public wallets do not exist; Supabase Auth is not the API's custom bcrypt identity | Replace password endpoints with Supabase Auth flows; map Auth UUID to profile ID only through auth_user_id. Never create/link legacy row by email |
| `/api/me`, profile patch, admin role | Missing profile fields/role/updated_at; `req.user.sub` is currently assumed to equal profile ID | Introduce verified Auth context plus server-resolved profile ID; profile updates limited to supported fields until reviewed additive design |
| Feed: posts media_*, caption, counters; users handle/display_name/avatar_url/verified; follows | posts currently contain title/slug/body/published; user projection fields absent; follows absent | Read feed from existing title/slug/body/published with explicit public visibility rules; add media/follow features only after additive schema proposal and synthetic tests |
| Upload/publish: media_uploads and posts media_url/media_type/caption/thumbnail_url/media_upload_id | media_uploads absent; all media post columns absent; existing static local disk path is not private Supabase Storage | Keep upload/publish disabled. Design private Storage object key, metadata, ownership, signed read URLs and cleanup before implementation |
| Comments read/write | comments base columns match; joined user handle/display_name/avatar_url do not. API author_id currently uses Auth token subject, while FK targets profile UUID | Resolve verified Auth UUID -> profile UUID. Join only public.users.name or an approved profile projection; preserve body/post/created_at semantics |
| Likes: likes table; posts.like_count | likes table and counter absent | Keep disabled until schema migration proposal, unique actor/post key, transactional count or derived count, and cross-user tests |
| Follows/profile counts: follows table; users.handle/avatar/bio/verified | follows and fields absent | Keep disabled; profile lookup by handle is not supported by current schema |
| Gift catalog/send: public gifts and gift_transactions; wallets.coin_balance; wallet_ledger legacy columns | Catalog/transaction tables absent in public; finance tables have different meanings and columns; no approved asset code | Keep all gift/coin routes disabled. Design against loopit_finance transactions and ledger only after asset and pricing decisions |
| Wallet: public wallets coin_balance/earnings_cents/reserved_earnings_cents; wallet_ledger user_id | finance wallets use per-asset available_units/reserved_units; ledger references wallet_id and bucket | Rewrite to read-only account/ledger projections only after an approved asset policy; never create a wallet or balance by assumption |
| Stripe webhook/checkout: public payment_events legacy columns; direct UPDATE wallets; legacy ledger insert | finance payment_events use provider_event_id/payload_hash/event_type/state/transaction_id; balances are ledger-derived/transaction-managed | Keep money movement disabled. Future webhook must verify provider event, hash payload, persist idempotency, create immutable transaction+ledger postings atomically, and never trust client price/balance |
| Withdrawals/admin rejection: cents, payout_destination, wallet cents columns, legacy ledger | finance withdrawal schema requires asset_code/amount_units/reserve transaction and settlement transaction; no payout_destination field | Keep disabled pending payout ownership review, second reviewer, provider/payout destination design and asset decision |
| LIVE/admin stats: live_rooms, users handle/display_name/avatar_url; withdrawal_requests legacy columns | live_rooms absent; finance withdrawal columns differ | Do not report these API stats as available. LIVE transport/token flow also remains unimplemented |
| Notifications/push: notifications and push_devices | Neither public table exists | Keep endpoints disabled until notification ownership, retention, push-token uniqueness and provider design are approved |
| Messaging/Socket.IO: conversations, conversation_members, messages; users display fields | All messaging tables absent; socket sender currently trusts custom JWT subject | Keep disabled until verified Auth identity and membership tables are designed/tested; never accept client sender IDs |
| Schema guard | Current guard expects 18 legacy public tables and therefore intentionally rejects the live schema | Replace with a versioned capability guard for the actual profile/content baseline; feature routes must independently require their reviewed capability set |

## Security and policy observations

- `public.users`, `public.posts`, and `public.comments` have RLS enabled. Current inspected policies use `auth.uid() = id` for users and `auth.uid() = author_id` for posts/comments, including own-row select policies. The users policy does not use `auth_user_id`; because profile IDs are distinct from Auth IDs by design, it is not a valid general profile lookup policy for mapped identities. The read-only catalog query ran as `postgres` and confirmed `rolbypassrls=true`, RLS enabled on all three tables, and SELECT/INSERT table privileges. The live API startup guard now requires a server DB role with BYPASSRLS plus explicit SELECT and the required INSERT privileges; it fails closed for a role that cannot bypass these RLS policies. Do not weaken RLS or expose a public list policy as a shortcut.
- No policies were returned for the inspected `loopit_finance` tables. RLS is enabled. A read-only `information_schema.role_table_grants` check showed explicit table privileges on the inspected application/finance tables for `postgres`, but no explicit SELECT/INSERT/UPDATE/DELETE grants to `anon`, `authenticated`, or `service_role` on those tables. The unresolved `public.\"LOOPIT WALLET \"` table has unusual non-read grants (including REFERENCES/TRIGGER/TRUNCATE) for API roles but no SELECT in this result. The actual backend connection role and schema USAGE privileges must be confirmed; do not assume service_role can query finance or use broad grants as a shortcut.
- Finance table checks and uniqueness constraints are important invariants; retain them and add tests around transaction state transitions and non-negative balances.
- Existing profile IDs and all seven legacy rows must remain unchanged. Bootstrap inserts a new profile only after a verified Auth user exists. If email collides with an unlinked legacy row, return a generic claim-required response; do not attach auth_user_id.
- Existing public profile ID, Supabase Auth UUID, and any future finance wallet ID are three distinct identifiers. Never interchange them.

## Safe implementation sequence (no production execution authorized)

1. Capture schema snapshot and verify table grants, RLS policies, constraints, triggers/functions, storage buckets/policies, and the unresolved `public."LOOPIT WALLET "` artifact using read-only inspection.
2. Build synthetic PostgreSQL fixtures matching the observed profile/content columns, including the absence of UUID defaults, and key primary/foreign/unique constraints. The current fixture verifies schema drift, published feed/comment SQL, Auth/profile bootstrap, and the end-to-end route journey. It still does not model every finance CHECK constraint, production RLS policy, trigger, or index. Add those cases before enabling finance routes.
3. Split the API into capability modules. Start with profile/content read routes only; remove the broad startup assumption that every legacy module's tables exist. Keep finance, media, messaging, follows/likes and LIVE routes disabled until their prerequisites exist.
4. Design additive forward-only migration proposals for missing social capabilities; review them against live constraints, RLS and existing row IDs. Do not execute remotely.
5. Implement Auth integration with server-side Supabase `auth.getUser(token)` verification, verified-email enforcement, auth_user_id lookup, and an idempotent transactional bootstrap. On an unlinked email collision, do not mutate the legacy profile.
6. For private media, use a private Storage bucket and short-lived signed URLs after upload ownership verification; remove local public static exposure only when the full replacement is tested.
7. Finance remains a separate gated milestone with an approved asset catalog, reviewer assignment, payout-provider ownership review, ledger invariants and replay/concurrency tests.

## Verification boundary

This assessment was gathered using read-only schema/catalog queries and GitHub source inspection. It did not run application queries against production, alter Auth settings, execute DDL/DML, create a Supabase branch, or incur staging compute. A local/synthetic Postgres test harness is still required before changing query implementations.

## Current branch implementation boundary

- `SUPABASE_AUTH_ENABLED=true` selects a capability-gated Express router. It exposes signup, login, logout, password recovery, refresh, password update, verified profile bootstrap, profile lookup, published feed reads, and comment reads/writes only.
- The startup assertion checks the live public profile/content columns, the required unique/FK constraints, and the current API role's required table privileges. It requires BYPASSRLS because the live public tables have RLS enabled and the server uses direct PostgreSQL queries; finance schema access is inventoried but not required for these routes.
- In this mode, unsupported legacy routes return 404; the local public-media static mount is disabled; Socket.IO messaging is rejected; finance, wallet, gift, payout, LIVE, follow, like, and upload routes remain disabled.
- The API generates UUIDs for new `public.users` rows and comments because the live `id` columns have no defaults. It resolves application profiles only with `auth_user_id`; case-insensitive email collisions return claim-required without linking.
- The live `public.posts` schema has no media URL or media metadata. The current feed is therefore a published text/content feed; it is not yet a video feed. Upload remains disabled until private Storage ownership and signed access are designed and tested.
- These changes are branch-only. No production database, RLS policy, Storage bucket, Auth setting, or deployment was changed.
