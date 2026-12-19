# LOOPIT Baseline Reconciliation — 2026-12-19

## Scope and safety

This report records a read-only inspection of the existing repository and Supabase project before implementation. No production SQL, migration, Auth setting, Storage policy, deployment, payment configuration, or user record was changed.

- Repository: https://github.com/drugcyber639-ctrl/LOOPIT
- Working branch: `phase2/security-supabase-foundation`
- Working branch head at inspection: `2c643817e02cae6e0e66ce9236d56c118a7660b9`
- Supabase project: `ddotwfribqyhoapebkxv`
- Supabase API URL: `https://ddotwfribqyhoapebkxv.supabase.co`
- Date: 2026-12-19

## Repository and branch reconciliation

The repository is public, active, and has `main` as its default branch. The following branches were present:

| Branch | Head |
| --- | --- |
| `fix/db-tls-and-migration-tracking` | `3eb2e54891c654b1002d3e4fec835c068c582a96` |
| `fix/supabase-migrations-and-db-ci` | `095bc743b8907807f1d78844a4c77dac875fe2fd` |
| `main` | `095bc743b8907807f1d78844a4c77dac875fe2fd` |
| `phase2/security-supabase-foundation` | `2c643817e02cae6e0e66ce9236d56c118a7660b9` |
| `phase3/complete-social-network` | `8675fad9f3c541c83e28b6293dea3e99d1e53311` |

The Phase 3 branch has one commit beyond Phase 2 but no file-level differences at the inspected heads. `main` is ten commits ahead of Phase 2 and contains seven changed files, including:

- `apps/api/src/db.js`: verified TLS for Supabase PostgreSQL hosts, bounded pool settings, and idle connection error handling.
- `apps/api/src/migrate.js`: advisory locking, per-file transactions, SHA-256 checksums, migration history, existing-table baseline guard, and a remote Supabase opt-in guard.
- `apps/api/migrations/003_api_only_access.sql`: enables RLS and revokes direct `PUBLIC`, `anon`, and `authenticated` table access for the 18 application tables.
- Updated setup, integration, and technical-assessment documentation.

These changes must be carried forward or independently reconciled into the working branch. Do not merge Phase 2 into `main`, force-push, or discard the Phase 3/TLS work.

## Repository architecture inspected

- Web: React 19 + Vite; current surface is a basic sign-in/feed screen.
- Mobile: Expo 54 / React Native / Expo Router; screens exist for feed, discovery, create, camera, profile, messaging, LIVE, wallet, creator, settings, and admin.
- API: Express 5 + Socket.IO; current authentication is bcrypt plus custom HS256 JWTs.
- Database adapter: `pg` connecting to a generic server-side `DATABASE_URL`.
- Media: current API implementation stores uploads on local disk and serves a public `/media` static route.
- Payments: Stripe Checkout and signed webhook handling exist behind server-side configuration; native Apple/Google purchase validation and a payout provider are not implemented.
- LIVE: room records exist, but actual LiveKit token issuance and publish/subscribe transport are not implemented.
- Client authentication: mobile stores the custom token in Expo SecureStore; web stores it in localStorage.

## Verified live Supabase state

### Existing application data

| Object | Live count | Important live columns |
| --- | ---: | --- |
| `public.users` | 7 | `id`, `name`, `email`, `created_at`, `auth_user_id` |
| `public.posts` | 9 | `id`, `author_id`, `title`, `slug`, `body`, `published`, `created_at` |
| `public.comments` | 14 | `id`, `post_id`, `author_id`, `body`, `created_at` |

All seven existing profile rows currently have `auth_user_id IS NULL`. The `auth_user_id` column already has a foreign key to `auth.users(id)`. No existing Auth users were present at inspection.

### Finance schema

Eight existing tables are present in `loopit_finance`:

- `wallets`
- `wallet_transactions`
- `wallet_ledger`
- `gifts`
- `creator_earnings`
- `withdrawal_requests`
- `payment_events`
- `idempotency_records`

All eight were empty at inspection. They have RLS enabled and no policies. Preserve the schema, constraints, foreign keys, and ledger design. Do not create duplicate `public.wallets`, `public.wallet_ledger`, or other parallel financial tables.

### RLS and Storage

- RLS is enabled on `public.users`, `public.posts`, and `public.comments`.
- Existing policies restrict these three tables to rows where `auth.uid()` equals the profile/author ID. The current profile IDs are distinct from Auth IDs; these policies must be reconciled before direct Data API access is enabled.
- The live project contains three private Storage buckets: `videos-private`, `post-media-private`, and `message-attachments-private`.
- Existing Storage policies enforce owner-folder checks for those private buckets and include a restrictive rollback-deny policy. Inspect and test these before changing any policy.
- The project has no application migration history entries. This is not permission to run the original migration chain: the existing public tables and finance schema already exist and differ from the repository's original `001_init.sql` / `002_security_ledger.sql`.

### Supabase findings

The Supabase checks reported eight finance tables with RLS enabled and no policies, seven unindexed foreign keys, and three unused indexes. These are review items, not automatic permission to change production.

## Critical compatibility findings

1. The repository's `users` model expects `handle`, `display_name`, `password_hash`, `avatar_url`, `bio`, `verified`, and `role`. Live `public.users` has only `id`, `name`, `email`, `created_at`, and `auth_user_id`. Supabase Auth must own passwords; do not add/copy password hashes into `auth.users`.
2. Repository `posts` expects video/media fields; live `public.posts` is a text-post schema. API queries cannot be pointed at live Supabase until a compatibility migration and API mapping are reviewed.
3. Repository finance queries target public-schema wallet tables, while live finance data is normalized under `loopit_finance`. Rework financial API queries against the existing finance model; do not create duplicate financial ledgers.
4. Existing RLS predicates compare Auth IDs with application profile IDs. Use `public.users.auth_user_id` as the identity mapping and keep application authorization in Express until the policy model is explicitly reconciled.
5. Existing accounts have no Auth identities and no `auth_user_id` mappings. Email equality alone is not proof of account ownership. Account linking requires an explicit, auditable ownership-verification flow.
6. The current static `/media` route is incompatible with the live private Storage buckets and must not be used to expose private media.

## File-by-file implementation plan and acceptance criteria

| Area / files | Planned work | Acceptance criteria |
| --- | --- | --- |
| `apps/api/src/auth.js`, `apps/api/src/server.js` | Replace custom JWT trust with verified Supabase Auth identities; map verified Auth UUID to `public.users.id` via `auth_user_id`; add an authenticated profile bootstrap path; keep admin authorization database-backed. | Invalid/expired tokens rejected; unlinked users cannot access profile-bound APIs; identity mapping is unique; no role is trusted from user metadata. |
| `apps/api/src/config.js`, `apps/api/src/db.js`, `apps/api/src/migrate.js` | Reconcile the TLS/pool/migration-safety implementation already on `main`; add required Supabase URL and publishable key configuration without secrets in client bundles. | Supabase TLS verifies certificates/hostnames; migration runner refuses unreviewed remote execution and existing-table adoption. |
| `apps/api/migrations/` | Prepare additive migrations for identity mapping/profile fields and API schema compatibility; baseline the existing schema rather than replaying original bootstrap migrations. | Existing IDs, row counts, constraints, and finance schema remain unchanged; migration dry-run/staging validation passes before any production approval. |
| `apps/web/src/main.tsx`, `apps/web/package.json`, new web auth helper | Add Supabase signup/login/recovery, session restoration/refresh, logout, and protected route handling. | Web uses Supabase-issued sessions; no custom app JWT or service-role key in browser code; expired sessions redirect safely. |
| `apps/mobile/app/_layout.tsx`, `apps/mobile/app/auth.tsx`, `apps/mobile/lib/api.ts`, `apps/mobile/package.json` | Add shared Supabase Auth with secure native persistence, protected navigation, refresh, and logout. | Android/iOS use the same Auth project and API; tokens stored with SecureStore; navigation waits for session restoration. |
| Social API routes and screens | Reconcile profile/post/comment schema, then complete feed, follows, likes, comments, search, and discovery. | API integration tests cover ownership, cross-user denial, and feed visibility. |
| Media API and clients | Replace local public media route with authenticated private Storage upload/delivery. | Upload limits/MIME validation, owner checks, conversation membership, and expiring signed URLs are tested. |
| Messaging and Socket.IO | Use verified Supabase identity mapped to profile ID; preserve membership checks; add read state and authorized attachments. | Cross-user conversation access fails; message events use server-derived sender identity. |
| Finance routes | Port to `loopit_finance` transaction/ledger/idempotency schema. | Concurrent/idempotent transfers, ledger reconciliation, non-negative balances, webhook replay, and withdrawals pass tests. |
| LIVE and moderation | Integrate actual LiveKit credentials/token issuance and moderation/reporting; clearly label unimplemented transport. | Real publish/subscribe tests pass; no simulated stream is called production LIVE. |
| CI/docs | Add migration, API, web, mobile, security, and recovery checks. | Results are recorded from actual runs; native builds are distinguished from JS bundle exports. |

## Phase gates and production approvals

No production changes were performed. The following still require explicit approval under the project instructions:

- Applying any migration or SQL DDL to the live Supabase project.
- Changing Auth provider, email-confirmation, redirect, password, or signing-key settings.
- Modifying existing RLS or Storage policies.
- Changing the production database URL, secrets, payment settings, or webhook configuration.
- Deploying the API, web app, Edge Functions, or media/streaming infrastructure.
- Publishing iOS/Android builds or changing store configuration.
- Merging into `main`.

The immediate next engineering step is Phase 1: implement Supabase-issued sessions and a server-side verified identity mapping, while preparing (but not applying) the additive profile/schema compatibility migration. Production cutover remains blocked until the mapping, migration, and rollback path pass staging validation.
