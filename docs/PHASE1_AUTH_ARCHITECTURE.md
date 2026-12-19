# Phase 1 Authentication Architecture — Review Draft

**Status:** Architecture proposal only. No authentication implementation or production changes are included in this commit.

## Current verified constraints

- Supabase project: `ddotwfribqyhoapebkxv`.
- The existing live `public.users` table contains seven profiles and already has nullable `auth_user_id` with a foreign key to `auth.users(id)`.
- All seven existing `auth_user_id` values are currently NULL; the inspected Auth user inventory was empty.
- The live `public.users` schema differs from the repository's historical application schema. The live table has `id`, `name`, `email`, `created_at`, and `auth_user_id`; it does not have the repository's `handle`, `display_name`, `password_hash`, `avatar_url`, `bio`, `verified`, or `role` columns.
- Live `posts` and `comments` are also structurally different from the repository's historical migrations. Finance data is held in the separate `loopit_finance` schema.
- Existing profiles, posts, comments, finance records, storage buckets, RLS policies, and foreign-key relationships must remain unchanged during the authentication cutover.
- No account can be linked safely by comparing email strings alone. The legacy profiles have no usable password hash in the inspected schema.

See `docs/BASELINE_RECONCILIATION_2026-12-19.md` for the complete Phase 0 inventory and constraints.

## Target architecture

1. **Identity provider:** Supabase Auth is the sole credential and session issuer for browser, Android, and iOS clients.
2. **Shared application API:** All clients continue to use the existing Express API for application data, social operations, messaging, media authorization, and financial workflows. Clients do not connect directly to PostgreSQL or finance tables.
3. **Token verification:** Express validates every supplied Supabase access token against the configured Supabase Auth service using the official Supabase Auth server-side identity endpoint (for example, `auth.getUser(token)`). The API must fail closed on invalid, expired, revoked, malformed, or unverifiable tokens. Do not decode a JWT and trust its claims as identity.
4. **Identity mapping:** After the Auth service confirms the user, the API resolves the profile using a parameterized query on `public.users.auth_user_id = verifiedAuthUser.id`. The verified Auth UUID and application profile UUID remain distinct values. Business logic uses the server-resolved profile ID.
5. **Authorization:** Resource ownership, conversation membership, admin roles, and financial authorization remain server-side checks. Never accept an actor/profile ID from a client as proof of identity. Do not trust editable Auth user metadata for role or permission decisions.
6. **Secrets:** Supabase URL and publishable key may be client configuration; service-role keys, database credentials, webhook secrets, and privileged tokens are server-only. Do not expose service-role credentials in Vite or Expo public environment variables.

## Client session design

### Web (React/Vite)

- Use the official Supabase JavaScript client with Authorization Code + PKCE flow.
- Persist the SDK-managed session using its supported browser storage and automatic refresh behavior; do not create a second custom JWT or manually rotate refresh tokens.
- Restore the session at application startup, subscribe to auth-state changes, and gate protected routes while restoration is pending.
- Require verified email before enabling account-dependent application operations.
- Sign out through the SDK and clear application-side cached identity state.

### Android and iOS (Expo / React Native)

- Use the same Supabase project and Auth APIs as web.
- Use the supported React Native Supabase client configuration with Expo SecureStore-backed session persistence and URL polyfill/deep-link handling as required by the selected SDK version.
- Configure app-link/deep-link return URLs for email verification and password recovery on both platforms.
- Restore the persisted session on startup and use SDK-managed token refresh. Do not store credentials or refresh tokens in ordinary AsyncStorage or application logs.
- Test real Android and iOS devices/simulators separately; a web build of the native UI is not evidence of native deep-link or secure-storage behavior.

### Express API and realtime

- Replace custom HS256 JWT verification only after the new Auth middleware and all consumers are migrated together.
- Use a shared middleware that obtains the bearer token, asks Supabase Auth to validate it, resolves the linked profile, and attaches a server-created identity context to the request.
- Apply the same verifier to Socket.IO handshakes; never accept an arbitrary `userId` from socket auth payloads.
- Keep anonymous endpoints explicitly allow-listed. All private REST and realtime operations must reject requests without a verified identity.
- Define token-verification timeout, rate limiting, fail-closed behavior, and observability without logging tokens or sensitive Auth responses.

## Required account flows

- **Registration:** Create a Supabase Auth identity with email confirmation enabled. Create a new application profile only after the Auth identity is confirmed and the email is verified, in a transaction-safe, idempotent server-side bootstrap. If the email conflicts with an unlinked legacy profile, do not link it automatically; route to the claim workflow.
- **Login:** Authenticate through Supabase Auth. The API resolves the linked profile after authoritative token validation.
- **Email verification:** Use provider-generated verification links and platform-specific redirect allow-lists. Verify return flows on web, Android, and iOS.
- **Password recovery:** Use Supabase's recovery flow and redirect back to a controlled web/native route. Do not accept a password-reset token as an application API access token.
- **Logout:** Revoke the current session through the SDK/provider, clear local session state, and disconnect authenticated sockets. Decide and document whether account-wide sign-out is offered separately.
- **Session restore/refresh:** Use official SDK lifecycle handling and test refresh-token rotation, app restarts, concurrent sessions, and network failures.

## Legacy profile claim — proposed proofing procedure

The seven legacy profiles are preserved and remain unlinked until their owners explicitly complete a claim. The initial flow should be:

1. User signs in or registers through Supabase Auth and completes email verification.
2. The API detects a possible legacy-profile email collision but does not expose profile details or confirm that an account exists to an unauthenticated requester.
3. The user explicitly starts a legacy-profile claim. The API creates a short-lived, single-use, high-entropy claim challenge, rate-limits attempts, and records an audit event.
4. Deliver the challenge through a verified channel already associated with the legacy record. If the legacy contact cannot be independently verified, require a documented manual support review using additional account-specific evidence. Do not treat a matching email string or a newly supplied email as sufficient.
5. The user submits the challenge and explicitly confirms the target profile. The server verifies challenge expiry, one-time use, account identity, and that the profile is still unclaimed.
6. In one transaction, atomically set `auth_user_id` only when it is NULL, enforce one-to-one mapping, consume the challenge, and write an audit record. A concurrent claim must fail without changing either account.
7. Notify the verified legacy contact that the profile was linked and provide a support/recovery route.

Before implementation, decide what independently verifiable legacy contact evidence exists. The inspected schema alone does not establish that a stored email is verified or currently controlled by the profile owner. No bulk linking, email-based auto-linking, or silent merge is permitted.

## Database changes to prepare for review (not executed)

A future additive migration may need to:

- Enforce a unique constraint/index on non-NULL `public.users.auth_user_id` if catalog inspection confirms it is not already unique.
- Add a dedicated legacy-claim challenge/audit table with strict server-only privileges, expiry, one-time consumption, and minimal retained data.
- Add only the minimum profile fields needed by the API after the actual live schema is reconciled.
- Add any new-user bootstrap constraints only after mapping existing IDs and foreign keys.

The existing `auth_user_id` foreign key should be inspected for exact definition and delete behavior before any change. Do not add a second column or duplicate user table. Do not alter existing profile IDs, post/comment references, finance tables, storage objects, or existing RLS/Storage policies as part of this proposal. Any new migration must be additive, tested against a schema-faithful staging copy, and separately approved before production use.

## RLS and financial-data implications

- The current Express API uses a server-side PostgreSQL connection. If that connection uses a privileged role that bypasses RLS, application authorization checks remain mandatory; RLS is not a substitute for API ownership checks.
- Do not apply `003_api_only_access.sql` as part of this work. Its hard-coded 18-table list does not match the verified live public schema.
- Do not expose `loopit_finance` or financial records through client-side Supabase queries. Finance operations remain server-only and must retain ledger, idempotency, and ownership invariants.
- Do not weaken existing RLS or Storage policies. Any future policy changes require a table-by-table policy review and separate approval.

## Implementation sequence after architecture approval

1. Reconcile actual Auth settings, redirect allow-lists, email provider configuration, current Auth inventory, and live catalog constraints using read-only inspection.
2. Select and pin a compatible Supabase SDK version for web and React Native; update workspace manifests and lockfile together.
3. Implement a testable server-side Auth provider adapter and middleware, with authoritative identity verification and profile mapping.
4. Add isolated tests for valid, invalid, expired, unverified, unlinked, and linked identities; profile lookup failures; authorization boundaries; and socket authentication.
5. Implement registration, email confirmation, login, recovery, logout, session restoration, and claim challenge APIs.
6. Migrate web, Android, and iOS clients to the same provider and session lifecycle.
7. Prepare additive SQL and a rollback/forward-recovery plan for review; test only on a disposable schema-faithful staging target.
8. Run integration tests for preservation of all seven existing profiles and their post/comment/financial relationships. Obtain explicit approval before any production Auth configuration or database change.

## Acceptance criteria

- All three clients use the same Supabase Auth project and provider.
- Express validates tokens authoritatively and derives the application profile ID from the verified Auth UUID.
- No client-supplied user ID, unverified JWT claim, or editable metadata grants access.
- Unlinked legacy profiles are not automatically claimed or recreated.
- Registration, verification, recovery, login, logout, refresh, route protection, REST protection, and Socket.IO protection are covered by automated tests.
- Existing profile IDs, posts, comments, finance records, and storage objects remain unchanged.
- Production Auth settings, schema, records, RLS, Storage, deployments, and main branch remain untouched until explicit approval.
