# Supabase Integration and Data-Preservation Plan

## What is currently known

The repository has no Supabase SDK, URL, project reference, migrations, or Supabase environment variables. Its API connects to a generic PostgreSQL `DATABASE_URL`. No existing Supabase schema or project metadata is available in this repository, so the remote project cannot yet be inspected. No Supabase connection or production query has been made.

## Target architecture

Use the existing Supabase project's PostgreSQL database as the single production database; do not provision another production database. The Express API remains the backend used by web and mobile. Its existing `pg` adapter can connect to Supabase PostgreSQL using a server-only connection string. A connection made with a privileged database role bypasses Supabase Row Level Security, so every private API path must continue to perform authenticated ownership and membership checks.

Adopt Supabase Auth only after inspecting its current users and auth configuration. If adopted, Supabase Auth becomes the single identity provider and the API verifies Supabase-issued access tokens. Do not copy password hashes into `auth.users` or create duplicate accounts. Existing accounts must be mapped by stable user ID/email only after conflict review; users whose password credentials cannot safely be migrated need an approved password-reset/linking flow.

## Existing repository table map to verify against Supabase

| Platform data | Current repository schema | Required inspection before mapping |
| --- | --- | --- |
| Accounts and profiles | `users` (handle, email, password hash, display name, avatar, bio, role) | Supabase `auth.users`, existing profile tables, ID relationships, roles, RLS |
| Followers/following | `follows` composite key | Existing follower/following keys, uniqueness, self-follow rules |
| Videos/posts | `posts`, `media_uploads` | Existing post IDs, media object keys, storage bucket policies |
| Likes/comments | `likes`, `comments` | Existing relation keys, counts/triggers, moderation fields |
| Messages | `conversations`, `conversation_members`, `messages` | Participant model, message IDs, media, RLS/policies |
| Wallets/transactions | `wallets`, `wallet_ledger`, `payment_events`, `withdrawal_requests` | Currency units, historical balances, provider references, idempotency, payout states |
| Gifts/earnings | `gifts`, `gift_transactions`, creator earnings in wallets/ledger | Existing gift catalog, price/creator-share policy, transaction relationships |
| Notifications | `notifications` | Read states, actor references, push token storage and retention |
| LIVE sessions | `live_rooms` | Provider room IDs, host/guest/viewer relations, status history |
| Verification | Not present in current migrations | Existing verification records and sensitive document storage |

This is a candidate mapping, not a claim that the Supabase project contains these tables.

## Required read-only discovery

Before writing an integration migration, obtain a schema-only export from the correct Supabase project (`pg_dump --schema-only --no-owner --no-privileges`) or equivalent read-only catalog report. Include table definitions, indexes, foreign keys, RLS policies, triggers, and storage bucket names/policies; redact credentials and row data. Confirm the project reference and production/staging distinction separately.

Then prepare a table-by-table mapping report including primary/foreign keys, duplicate/conflicting IDs, ownership constraints, row counts, auth identity linkage, and media object locations. No bulk account or financial record export is needed for the initial schema review.

## Migration and cutover gates

1. Review the read-only schema and confirm the target project.
2. Produce an additive migration only; preserve existing IDs, rows, relations, and storage objects. Never drop, truncate, reset sequences, or replace existing user tables.
3. Validate the migration on a disposable branch/staging database cloned from the reviewed schema.
4. Compare row counts, uniqueness, foreign-key integrity, balances against ledgers, and representative account relations before/after.
5. Test API auth, account linking, feed, messages, wallet, and media against staging.
6. Prepare backup/rollback steps and obtain explicit approval before any production migration or changing production `DATABASE_URL`.
7. Cut web and mobile over to the same API/database only after approval and verified backup.

The repository's `npm run migrate -w apps/api` applies SQL to whichever database `DATABASE_URL` names. It is an explicit command, not production-safe by itself; do not run it against Supabase before the schema review and approval gates above.
