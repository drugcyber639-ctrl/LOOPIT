# Phase 2 Security Foundation

## Implemented in this branch

- API startup rejects missing, short, or placeholder JWT secrets and requires `DATABASE_URL`.
- JWT verification only accepts HS256.
- Public feed/profile/health routes are separated from authenticated wallet, upload, publish, follow, LIVE-host, messaging, notification, payment-checkout, and admin routes.
- The following feed requires a valid session.
- Admin role is re-read from PostgreSQL for each privileged action rather than trusted only from a long-lived token claim.
- API and sensitive routes have per-process request limits; Socket.IO sessions require a JWT and conversation membership is checked on room joins and each message.
- Conversation messages persist in PostgreSQL and use the authenticated user ID as sender.
- Uploads have a 100 MiB per-file default and a 500 MiB per-account daily quota. MIME declarations are allow-listed and checked against file signatures; posts may reference only media uploaded by their author.
- Wallet mutations use row locks and idempotency keys. Gift spending and creator credits write ledger entries within one transaction. Withdrawal requests reserve earnings atomically; an authorized admin can reject a request to release its reservation.
- Stripe Checkout is created server-side from an environment-defined package/price map. Coin credits are applied only after a timestamp-bounded, HMAC-verified Stripe webhook event marked paid; provider event IDs and wallet ledger keys are unique.
- Added SQL migration `002_security_ledger.sql` uses additive table/column/index operations and contains no deletes, drops, or truncations.

## Important remaining limits

- In-process rate limits are per API process and reset on restart. Production needs a shared gateway/Redis-backed limiter or an equivalent managed service.
- Media storage is still local disk; S3/Supabase Storage upload, malware scanning, transcoding, and signed private media URLs are not implemented.
- `CREATOR_EARNINGS_CENTS_PER_COIN` defaults to zero, which disables gift sending. Product owners must approve and configure the conversion policy before enabling it.
- Stripe web checkout requires configured package IDs, secret key, webhook secret, and public HTTPS URL. Native Apple/Google IAP receipt validation and creator payout provider integration are not implemented.
- Rejected withdrawals can release reservations. Paid settlement still requires a provider-backed payout flow and audited reconciliation.
- Supabase schema/auth integration is blocked pending read-only project schema discovery and explicit production migration approval.

## Local validation

These checks use the local development database and do not establish production readiness:

- API unit tests: 5 passed.
- Mobile TypeScript check: passed.
- Expo ESLint: completed with 0 errors and 9 warnings (unused imports, one hook dependency warning, and array-type style warnings).
- Web production build: passed.
- Expo iOS and Android JavaScript exports: passed; these are bundle exports, not signed native builds or device tests.
- API integration smoke checks passed for private-feed authentication, admin denial, user search/profile privacy, conversation membership and messaging, upload MIME rejection, Socket.IO authentication/membership, and checkout being disabled without payment credentials.
- API JavaScript syntax checks: passed.
- `npm audit`: 26 advisories remain (6 high, 20 moderate, 0 critical); `npm audit --omit=dev` also reports 26. The findings span Expo/React Native build dependencies and transitive packages; npm's suggested core framework fixes require major version changes. Do not mask them with unverified overrides.

Migration `002_security_ledger.sql` was applied only to the loopback development database and rerun there to confirm idempotence. No production Supabase connection, migration, deployment, commit, or push was performed.
