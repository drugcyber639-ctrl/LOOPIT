# LOOPIT Phase C — Supabase Auth and first live-schema journey

**Branch:** `phase2/security-supabase-foundation`  
**Current tested head:** `dc08afec88bbe7be21f753342b99053e0539d0f1`  
**Latest CI run:** `50506527704` (success)  
**Session hardening:** `a5129a816591b33ab2bdb59b4a18e472fd382e42` serializes web refreshes; `316cb2b9456ae404d2b7f6daafe291a2fb059e94` through `763a0eb2a6a6a25fc1c6570192a7c9df7d595978` adds refresh-token fallback for logout when access tokens expire.

## Server architecture

The Express API has a new capability-gated router in `apps/api/src/live-api-router.js`. It is mounted only when `SUPABASE_AUTH_ENABLED=true`. In this mode, a route allow-list blocks all legacy endpoints not yet ported to the verified live schema.

Enabled routes:

| Method | Route | Behavior |
|---|---|---|
| POST | `/api/auth/register` | Supabase Auth signup; no application profile is created yet |
| POST | `/api/auth/login` | Supabase password login and verified-email check |
| POST | `/api/auth/logout` | Supabase session revocation and web cookie clearing |
| POST | `/api/auth/recover` | Non-enumerating password recovery email request |
| POST | `/api/auth/refresh` | Rotates Supabase access/refresh tokens |
| POST | `/api/auth/password` | Updates password after verifying the recovery access token |
| POST | `/api/auth/bootstrap` | Idempotently creates or retrieves the mapped application profile |
| GET | `/api/me` | Returns the profile mapped from the verified Auth UUID |
| GET | `/api/feed` | Reads published rows from the live `public.posts` schema |
| GET/POST | `/api/posts/:id/comments` | Reads comments and creates authenticated comments |

All protected requests call Supabase Auth `/auth/v1/user` to validate the bearer token (or the token carried in the encrypted web cookie). The API does not treat a locally decoded JWT as identity proof.

## Profile safety

- New profile IDs are generated with Node's cryptographic `randomUUID()` because the live `public.users.id` column has no database default.
- `auth_user_id` is the only mapping from Auth identity to application profile ID.
- Bootstrap is transactional, idempotent, and serialized with transaction-scoped advisory locks for both Auth UUID and normalized email.
- The live unique constraint and foreign key are required by the startup schema check.
- A case-insensitive email collision with an unlinked profile returns `LEGACY_PROFILE_CLAIM_REQUIRED`; no automatic link occurs.
- Auth signup metadata supplies a display name if the client has been restarted before bootstrap.
- The seven original profiles remain unlinked. Synthetic tests verify that count and mapping state.

## Session handling

- **Web:** Supabase access/refresh tokens are encrypted with AES-256-GCM and stored in a 30-day, HttpOnly, SameSite=Strict cookie. The cookie is Secure in production. JavaScript never receives either token. The web client refreshes the cookie session on 401 and serializes concurrent refresh attempts.
- **Android/iOS:** Access and refresh tokens are stored with Expo SecureStore. The mobile API client refreshes once on 401 and persists rotated tokens.
- The publishable key is used for Auth REST requests. No service-role key is used or exposed.
- Cookie-based production deployment expects the web and API origins to be same-site and the configured `WEB_ORIGIN` to be exact.

## Required owner configuration before enabling

No production Auth settings were changed. The branch's example environment keeps `SUPABASE_AUTH_ENABLED=false`.

Before setting it true, the owner must verify/configure:

1. Supabase Auth email provider is enabled and **Confirm Email** is enabled.
2. `SUPABASE_EMAIL_CONFIRMATION_REQUIRED=true` is set only after that dashboard setting is confirmed.
3. Web and mobile signup/recovery callback URLs are added to the Supabase Auth redirect allow-list:
   - `SUPABASE_WEB_REDIRECT_URL`
   - `SUPABASE_MOBILE_REDIRECT_URL`
   - `SUPABASE_WEB_RECOVERY_REDIRECT_URL`
   - `SUPABASE_MOBILE_RECOVERY_REDIRECT_URL`
4. `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and a fresh random `SUPABASE_SESSION_SECRET` (at least 32 characters) are supplied as server environment variables.
5. The API's `DATABASE_URL` connects with a server-side PostgreSQL role that has the required public table privileges and BYPASSRLS. The live `public.users`, `public.posts`, and `public.comments` tables have RLS enabled; the direct-SQL API mode intentionally fails startup if the runtime role cannot bypass those policies. The catalog check performed through the Supabase read-only connection observed `postgres` with BYPASSRLS, but the production API's actual `DATABASE_URL` role has not been verified.

The API startup guard checks the live public columns, primary/unique/foreign-key constraints, SELECT/INSERT privileges, and BYPASSRLS. Finance tables are inventoried but are not required by this Auth/feed/comment mode because all finance routes remain disabled.

## Client status

- Web: registration, verification callback landing, login, profile bootstrap, persistent cookie session, refresh, logout, recovery and password reset, published feed and comments.
- Android/iOS: registration, verification deep-link landing, login, SecureStore persistence, refresh, logout, recovery and password reset, published feed and comments.
- Both clients use the same API and database schema. Neither client uses the legacy custom JWT in Supabase mode.

## Explicitly incomplete

- **Video feed:** live `public.posts` has no media URL or media metadata column. The current feed renders published text/content only.
- **Video upload:** disabled. No private Storage bucket, upload signing, object ownership policy, or media-to-post authorization has been implemented or tested. No public local-disk fallback is available in Supabase mode.
- Likes, follows, creator features, LIVE, messaging/Socket.IO, notifications, push registration, admin, wallet, gifts, withdrawals, payouts and payment events are not enabled in this API mode.
- There has been no real end-to-end call against the production Supabase Auth provider; Auth calls are unit-tested with mocked GoTrue responses, and the API journey is integration-tested against a synthetic PostgreSQL schema.
- No production migrations, Auth setting changes, RLS changes, Storage changes, staging resources, deployment, store submission, merge, or rebase were performed.

## Test coverage

The synthetic PostgreSQL integration suite covers:
- Live profile/content columns and required constraints.
- Explicit UUID generation with no database UUID defaults.
- Seven legacy profiles preserved and unlinked.
- Email collision refusing automatic claim.
- Concurrent idempotent bootstrap.
- Published feed and comments against live column names.
- End-to-end signup → verified login → profile bootstrap → profile lookup → feed → comment → token refresh → password recovery/update → logout.
- Encrypted web-cookie login, refresh, and logout.
- API startup remaining independent of finance-schema access when finance routes are disabled.
- Schema drift detection.

GitHub Actions run `50506527704` completed successfully on current head `dc08afec88bbe7be21f753342b99053e0539d0f1`: API **33/33 passed, 0 failed, 0 skipped**; mobile TypeScript passed; mobile lint passed; web production build passed; dependency audit remained at **20 findings (2 high, 18 moderate)**.
