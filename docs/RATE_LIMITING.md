# Shared PostgreSQL rate limiting

LOOPIT's HTTP rate limits use the existing PostgreSQL connection pool. All API instances using the same database and `RATE_LIMIT_HASH_SECRET` (or the same fallback auth secret) share counters.

## Schema change

Migration `apps/api/migrations/004_shared_rate_limits.sql` creates only `public.loopit_rate_limit_counters` and its expiry index. Its composite primary key is `(identity_hash, scope)`. It stores an HMAC-SHA-256 digest, route scope, window timestamps, and bounded request count—not user IDs, IP addresses, access tokens, refresh tokens, cookies, email addresses, or passwords.

RLS is enabled and privileges are revoked from PUBLIC, `anon`, and `authenticated`. No client-role grants are added. The API's effective PostgreSQL role must own the table (recommended) or be a superuser / role with `BYPASSRLS` plus all four required table privileges (`SELECT`, `INSERT`, `UPDATE`, `DELETE`). Ordinary grants to a non-owner do not bypass RLS when the table has no policies. The API now checks these requirements at startup and refuses to serve if they are not met. The migration runner and API both import `apps/api/src/db.js` and use `DATABASE_URL`; when run normally, they therefore use the same effective database role. No existing application table, record, RLS policy, or unrelated grant is altered. Migration 003 is unchanged.

Rollback is `apps/api/migrations/rollback/004_shared_rate_limits.sql`. It drops only this dedicated table and its index, deleting rate-limit history only. **It has not been executed** and requires separate approval.

## Atomic counter behavior

Each limited request runs one parameterized PostgreSQL `INSERT ... ON CONFLICT ... DO UPDATE`. The composite primary key serializes updates for the same hashed identity and scope. PostgreSQL atomically increments the count or resets an expired window. The count saturates at `max + 1` to avoid integer overflow. Unrelated identities use different primary-key entries.

Authenticated routes use the verified stable Auth/profile subject, not access tokens or cookies, so opening another session does not reset an account quota. Anonymous and pre-auth requests use client IP. Both are HMACed with `RATE_LIMIT_HASH_SECRET`, falling back to the existing Supabase session secret or legacy JWT secret. Every API instance must use the exact same effective secret. Changing this key creates a new digest namespace and effectively resets existing quotas; a rolling rotation can temporarily split counters between old-key and new-key instances. Rotate all instances together during an approved quota-reset window, or design and test a separate dual-key transition before rotating.

Exceeded quotas return HTTP 429 and a positive `Retry-After`. PostgreSQL failures or a missing table fail closed with HTTP 503 and `Retry-After: 5`. API startup checks the required columns, table privileges, ownership / RLS-bypass capability, and enabled RLS before accepting traffic.

## Cleanup and expected load

Each API instance schedules cleanup every 60 seconds. A transaction-scoped advisory lock ensures only one instance cleans at a time. It deletes at most 5,000 expired rows using the indexed `expires_at` column and `FOR UPDATE SKIP LOCKED`; active rows are not touched. Cleanup is outside the request path.

Each applicable limiter performs one indexed upsert. Requests through both the global IP limiter and a route-specific limiter normally perform two upserts. Counter write rate is limited requests per second multiplied by applicable limiter layers. Cleanup adds at most one indexed batch delete per minute. Monitor table size, database write latency, and cleanup backlog under production-like load; tune batch size/cadence only after measuring.

The coarse global limit is 600 requests/minute/IP and auth group limit is 10/minute/IP. Existing route-specific quotas remain, now keyed by stable verified identity after authentication.

## Safe application procedure

- This change adds code and migration files only. No live Supabase connection or migration was used.
- Integration tests apply migration 004 only to uniquely named disposable local PostgreSQL databases created from `MIGRATION_TEST_DATABASE_URL`; non-loopback hosts are rejected.
- The migration runner normally processes every pending migration in lexical filename order. If 003 and 004 are both pending, an unfiltered `npm run migrate` attempts 003 first and then 004; it is not a 004-only procedure.
- For a separately approved 004-only operation, use the exact allowlist: `MIGRATION_FILES=004_shared_rate_limits.sql npm run migrate -w apps/api`. The runner validates the filename and processes only that selected migration; it leaves a pending 003 untouched. Do not omit `MIGRATION_FILES` when the intention is to apply 004 independently. The allowlist is not approval to run it against any environment.
- Apply 004 using the same `DATABASE_URL` role that the API will use, so that role owns the new table and bypasses its RLS. If a different migration role is used, stop and review the required ownership / `BYPASSRLS` and table privileges before starting the API. Do not grant access to `anon`, `authenticated`, or `PUBLIC`.
- Apply migration 004 to a reviewed non-production database only after separate approval, using the same database role as the API, then verify startup and shared-counter behavior.
- Keep `MEDIA_UPLOADS_ENABLED=false`.

## Reverse-proxy client IPs

Express currently uses its secure default, `trust proxy = false`. This ignores client-supplied `X-Forwarded-For` values, so a direct client cannot rotate its rate-limit identity by spoofing that header. Behind a hosting proxy, however, `req.ip` will normally be the proxy's socket address rather than the originating client address; anonymous clients may therefore share a proxy-level quota.

Do not set `trust proxy = true` blindly. Before enabling forwarded-IP support, verify the exact hosting topology and trusted proxy CIDRs / hop count, and confirm the edge proxy removes incoming forwarded-IP headers and writes its own. Configure Express to trust only those known proxy addresses (or a fixed hop count only when every request follows that exact path), before the rate-limit middleware. Test both legitimate forwarded client IPs and direct spoofed `X-Forwarded-For` requests from untrusted peers. No deployment-specific proxy topology is present in this repository, so this review does not enable proxy trust.
