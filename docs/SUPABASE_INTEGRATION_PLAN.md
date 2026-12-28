# Supabase Integration and Data-Preservation Plan

## Verified remote project state

Read-only inspection on 2026-12-19 confirmed the configured project reference `ddotwfribqyhoapebkxv` is active and healthy in `us-west-2`, running PostgreSQL 17.

- The `public` schema contains no LOOPIT application tables.
- Supabase migration history contains no application migrations.
- The wider schema inventory contains Supabase-managed `auth`, `storage`, `realtime`, and `vault` objects; these are not LOOPIT application tables and must be preserved.
- `storage.buckets` contains no configured buckets.
- No Supabase Edge Functions are deployed.
- Supabase security, performance, and health checks completed with no reported findings at the time of inspection.

This is a schema/object inventory, not a full database backup or a row-level audit of every managed system table. No schema changes, data writes, or migrations were performed during discovery.

## Existing LOOPIT architecture

- The Express API uses `pg` to connect to PostgreSQL through a server-only `DATABASE_URL`.
- Existing authentication is bcrypt password hashing plus HS256 JWTs. This integration plan does not replace it with Supabase Auth.
- The web and Expo/React Native clients call the shared Express API; neither should connect to PostgreSQL directly.
- `apps/api/migrations/001_init.sql` and `002_security_ledger.sql` define the current 18 application tables. They remain unchanged.
- The existing API has direct SQL ownership and conversation-membership checks. A privileged server-side database connection bypasses RLS, so these API checks remain mandatory.
- The repository previously had no Supabase-specific database TLS setting, no durable migration ledger, and no Supabase Storage bucket configuration.

## Data-preservation and migration plan

1. Keep the existing project and managed Supabase schemas intact. Never reset the project or drop tables to make migrations pass.
2. Use the repository migrations as the application schema source of truth, but compare each object against the remote catalog immediately before any migration.
3. Keep the API database URL and credentials in a server-side secret store. Supabase database hosts must use TLS with certificate verification. Prefer the Supabase pooler when its mode and the API's connection behavior are appropriate.
4. The migration runner uses a PostgreSQL advisory lock, per-file transactions, SHA-256 checksums, and a migration-history table. It refuses to adopt existing LOOPIT tables without a reviewed baseline and blocks Supabase-hosted URLs unless explicitly enabled for an approved migration.
5. Migration `003_api_only_access.sql` enables RLS on the 18 application tables and revokes table privileges from `PUBLIC`, `anon`, and `authenticated` where those roles exist. This matches the current server-only Express/custom-JWT architecture; no direct client Data API policies are intended. The API database role must be the approved server-side role capable of accessing these tables. This migration has not been applied remotely.
6. Before any remote application, confirm backup and recovery arrangements, validate the complete migration chain on a disposable staging/branch database, inspect the generated schema and RLS state, and test all API flows. Obtain explicit approval before any production migration or production credential change.

## Supabase Storage and other providers

No storage buckets or Edge Functions were present during inspection. Supabase Storage is therefore not integrated yet. Before enabling uploads, define public and private bucket boundaries, object-key ownership, size/MIME restrictions, signed URL behavior, lifecycle/deletion policy, and Storage RLS policies. Do not bulk-copy or delete media during initial integration.

LiveKit, Stripe, Expo push, media processing, email delivery, hosting, and monitoring remain separate provider integrations. Use test credentials and server-side environment variables; do not fabricate credentials or production events. Native Apple/Google digital-goods billing requires a separate store-compliant integration and receipt verification.

## Required approval gates

- No destructive DDL, table reset, data deletion, or migration that could change existing records without explicit approval.
- No production migration until backup, rollback, staging, and schema-diff checks are complete.
- No production credential changes, paid service provisioning, deployment, or app publication without approval.
