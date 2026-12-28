# Shared PostgreSQL rate limiting

LOOPIT's HTTP rate limits use the existing PostgreSQL connection pool. All API instances using the same database and `RATE_LIMIT_HASH_SECRET` (or the same fallback auth secret) share counters.

## Schema change

Migration `apps/api/migrations/004_shared_rate_limits.sql` creates only `public.loopit_rate_limit_counters` and its expiry index. Its composite primary key is `(identity_hash, scope)`. It stores an HMAC-SHA-256 digest, route scope, window timestamps, and bounded request count—not user IDs, IP addresses, access tokens, refresh tokens, cookies, email addresses, or passwords.

RLS is enabled and privileges are revoked from PUBLIC, `anon`, and `authenticated`. The API database connection role must own the table or receive separately reviewed privileges. No existing application table, record, RLS policy, or unrelated grant is altered. Migration 003 is unchanged.

Rollback is `apps/api/migrations/rollback/004_shared_rate_limits.sql`. It drops only this dedicated table and its index, deleting rate-limit history only. **It has not been executed** and requires separate approval.

## Atomic counter behavior

Each limited request runs one parameterized PostgreSQL `INSERT ... ON CONFLICT ... DO UPDATE`. The composite primary key serializes updates for the same hashed identity and scope. PostgreSQL atomically increments the count or resets an expired window. The count saturates at `max + 1` to avoid integer overflow. Unrelated identities use different primary-key entries.

Authenticated routes use the verified stable Auth/profile subject, not access tokens or cookies, so opening another session does not reset an account quota. Anonymous and pre-auth requests use client IP. Both are HMACed with `RATE_LIMIT_HASH_SECRET`, falling back to the existing Supabase session secret or legacy JWT secret. Changing this key resets effective counter identities; rotate deliberately.

Exceeded quotas return HTTP 429 and a positive `Retry-After`. PostgreSQL failures or a missing table fail closed with HTTP 503 and `Retry-After: 5`. API startup checks that the table exists before accepting traffic.

## Cleanup and expected load

Each API instance schedules cleanup every 60 seconds. A transaction-scoped advisory lock ensures only one instance cleans at a time. It deletes at most 5,000 expired rows using the indexed `expires_at` column and `FOR UPDATE SKIP LOCKED`; active rows are not touched. Cleanup is outside the request path.

Each applicable limiter performs one indexed upsert. Requests through both the global IP limiter and a route-specific limiter normally perform two upserts. Counter write rate is limited requests per second multiplied by applicable limiter layers. Cleanup adds at most one indexed batch delete per minute. Monitor table size, database write latency, and cleanup backlog under production-like load; tune batch size/cadence only after measuring.

The coarse global limit is 600 requests/minute/IP and auth group limit is 10/minute/IP. Existing route-specific quotas remain, now keyed by stable verified identity after authentication.

## Safe application procedure

- This change adds code and migration files only. No database connection or migration was run during implementation.
- Integration tests apply migration 004 only to a uniquely named disposable local PostgreSQL database created from `MIGRATION_TEST_DATABASE_URL`; non-loopback hosts are rejected.
- Do not run `npm run migrate` against live Supabase. The existing runner processes all pending migrations in order; migration 003 needs its own review and approval before any environment applies it.
- Apply migration 004 to a reviewed non-production database only after separate approval, using the same database role as the API, then verify startup and shared-counter behavior.
- Keep `MEDIA_UPLOADS_ENABLED=false`.