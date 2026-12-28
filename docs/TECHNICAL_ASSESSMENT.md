# LOOPIT Technical Assessment

## Current repository foundation

The repository now contains a shared application foundation rather than only a README:

- **Web:** React 19 / Vite. The current web screen provides a basic login and feed view; full navigation, creator tools, messaging, uploads, notifications, and moderation workflows remain incomplete.
- **Mobile:** Expo 54 / React Native / Expo Router. Screens exist for feed, discovery, create, camera, profiles, messaging, LIVE, wallet, creator, settings, and admin. Several screens are partial UI/API integrations and require native-device and end-to-end validation.
- **Backend:** Express 5 / Node.js REST API plus Socket.IO. It includes bcrypt password hashing, HS256 JWT authentication, local media upload handling, social feed/follow/like/comment endpoints, messaging, wallets, Stripe Checkout/webhook handling, push-token registration, LIVE room records, and limited admin endpoints.
- **Database:** PostgreSQL through `pg`; two original migrations define 18 application tables. The API uses custom application authentication rather than Supabase Auth.
- **Payments:** Stripe Checkout and webhook crediting are implemented behind server configuration. Apple/Google native in-app purchase validation and a payout provider are not implemented.
- **LIVE:** the API can create/list room records, but a LiveKit token endpoint and real publish/subscribe transport are not implemented.
- **Storage:** uploads currently use local disk and public API media paths. Supabase Storage and private object delivery are not configured.

## Verified Supabase state

The configured project `ddotwfribqyhoapebkxv` was reachable and active/healthy on PostgreSQL 17. Read-only inspection found no LOOPIT application tables in `public`, no application migrations in the migration history, no Storage buckets, and no deployed Edge Functions. Supabase-managed system schemas and their objects were present and were not modified.

## Priority gaps

1. Complete database TLS/pooling and migration safety before any remote schema application.
2. Apply an API-only access model with RLS enabled and no direct anon/authenticated table access; preserve Express authorization checks.
3. Configure the server-side Supabase database connection through a secure secret store and validate it against a non-production target.
4. Replace local-disk media handling with defined public/private Storage buckets and authorization policies.
5. Implement real LiveKit room tokens and client publish/subscribe flows.
6. Complete messaging features (read receipts, media, blocking, reporting) and social features (reposts, saved posts, hashtags/trending, content reporting).
7. Complete creator analytics, payout-provider workflow, moderation tools, and store-compliant native digital-goods purchases.
8. Expand the web client beyond the current sign-in/feed surface and complete native iOS/Android validation.
9. Add integration, authorization, financial-invariant, storage, and end-to-end tests; existing API unit tests are limited.

## Safety and deployment status

No Supabase application migration, production credential change, deployment, app publication, or data mutation was performed during this assessment. Existing bcrypt/JWT authentication is preserved. The project is not production-ready until the gaps above are implemented and verified with staging and native-device tests.
