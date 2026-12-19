# LOOPIT Phase A Repository Audit and Build Plan

**Status:** Read-only repository audit complete; implementation authorized but not started in this commit.
**Authorized branch:** `phase2/security-supabase-foundation`
**Audited head:** `a756941beb8de44badc222c190086a769fe9e4c6`
**Audit date:** 2026-12-19
**Production/staging changes:** None.

## 1. Scope inspected

The complete Git tree at the audited head contains 77 entries (text source/configuration/docs plus three PNG assets). Inspected all text files in:

- Root workspace manifests, lockfile header, environment template, Docker Compose, ignore rules, and README.
- API source, both SQL migrations, and all existing API test files.
- Web entry point, styles, and Vite HTML.
- Expo app configuration, all route/screen files, shared API/media helpers, TypeScript and lint configuration, and EAS profiles.
- All project documentation, including the Phase 0 baseline, Phase 1 Auth architecture, legacy account claim specification, security, integration, setup, testing, technical assessment, privacy, terms, and store submission documents.

The three PNG assets were inventoried by path and size; they were not modified. No `.github/workflows` files are present in this tree.

## 2. Current implementation inventory

### Backend

- Express 5 REST API and Socket.IO server are implemented in `apps/api/src/server.js`.
- Current API authentication in `apps/api/src/auth.js` signs and verifies custom HS256 JWTs with 30-day expiry. Registration and login use local bcrypt hashes and issue those tokens.
- Socket.IO also trusts the same custom JWT and derives its sender from the token subject.
- Routes exist for authentication, feed, profile updates, upload/publish, comments, likes, follows, search, gifts, wallet, withdrawals, Stripe Checkout/webhook, LIVE room records, notifications, push tokens, conversations/messages, and admin stats/withdrawal rejection.
- Existing tests are limited to `apps/api/test/auth.test.js` and `apps/api/test/security.test.js`.

### Web and mobile

- Web is React 19 + Vite. Its current entry point is a basic feed and login form; its custom token is stored in browser localStorage.
- Mobile is Expo 54 / React Native 0.81 / Expo Router. It includes screens for feed, discovery, creation, camera, editor, profiles, inbox/chat, LIVE, wallet, creator, settings, and admin. Mobile stores the custom token in Expo SecureStore.
- Several mobile screens are placeholders or incomplete workflows: discovery uses static tags; public profile is a placeholder; LIVE viewer has no stream transport; recharge is a notice rather than a purchase flow; Creator Studio has a withdrawal form but no analytics; admin has read-only aggregate stats.
- Web and mobile use the same API URL pattern, but do not yet share a Supabase Auth session model or a complete shared API contract.

### Database and media

- Repository migrations `001_init.sql` and `002_security_ledger.sql` describe the historical public-schema model.
- The inspected live Supabase schema is materially different: `public.users` has `id`, `name`, `email`, `created_at`, and nullable `auth_user_id`; live posts/comments also differ; finance tables live in `loopit_finance`.
- The live project already has seven unlinked legacy profiles. Email equality is not ownership evidence. The approved claim rules in `docs/LEGACY_ACCOUNT_CLAIM_SPEC.md` remain mandatory.
- Existing live finance tables and private Storage buckets must be treated as canonical. Do not create parallel public wallet tables or expose private media through the current public `/media` route.
- Current media upload writes local files and records public URLs. Supabase private Storage integration, signed delivery, malware scanning, and transcoding are not implemented.
- The repository migration runner has checksum/advisory-lock/remote-host safeguards, but the historical migration chain is not a baseline for the live schema. The Phase 2 tree has only migrations 001 and 002; do not replay them against production.

## 3. Highest-priority risks

1. **Identity:** Custom JWTs remain the sole API/Socket.IO identity. Replace with Supabase Auth verification and server-side `auth_user_id` to profile mapping before expanding protected functionality.
2. **Schema mismatch:** Most API queries assume columns/tables absent from the live schema. Produce an explicit compatibility map and reviewed additive migration design before enabling those routes.
3. **Legacy claims:** Preserve all seven profiles; never link by email. Claims require independently verified evidence and authorized review. Inconclusive claims remain unclaimed.
4. **Finance:** Current API targets the wrong schema. Do not enable wallet, gift, purchase, or payout writes until the `loopit_finance` model, asset policy, immutable ledger rules, and provider settlement lifecycle are reconciled.
5. **Media privacy:** Replace local public static media with private object storage and authorization before treating uploads as production-safe.
6. **Messaging and realtime:** Membership checks exist, but need automated cross-account denial, sender-identity, attachment, rate-limit, and persistence tests.
7. **Quality gates:** No CI workflows or broad API integration tests exist. The current unit suite is not sufficient for release claims.

## 4. Phase plan and acceptance gates

### A — Repository audit
- Complete: inspect all 77 tree entries and record architecture, gaps, blockers, and safe sequence.
- Acceptance: no source changes, no production/staging changes, preserve existing documentation history.

### B — Shared backend and database compatibility
- Build a table-by-table map from repository query usage to the verified live public and `loopit_finance` schemas.
- Separate application profile IDs from Supabase Auth UUIDs.
- Design additive, forward-only compatibility migrations; preserve all existing IDs, rows, constraints, finance records, RLS and Storage state.
- Reconcile existing DB TLS/pool behavior and migration guardrails without applying SQL remotely.
- Acceptance: migration review and synthetic/local tests; no production execution. Do not create a Supabase staging branch unless separately authorized.

### C — Authentication foundation
- Supabase Auth is the sole credential/session issuer for web, Android, and iOS.
- API and Socket.IO must verify tokens against Supabase Auth; do not trust decoded JWT claims alone.
- Resolve application profile IDs only through verified `auth_user_id` mappings.
- Require verified email and fail closed when Auth configuration or identity mapping is unavailable.
- Bootstrap new profiles transactionally and idempotently. An email collision with an unlinked legacy profile returns a generic claim-required outcome; never auto-link.
- Implement session restore, refresh, logout, registration, and recovery consistently across clients.
- Acceptance: unit and integration tests for invalid/expired/unverified tokens, missing mappings, bootstrap retries/races, legacy collisions, and Socket.IO identity.

### D — Core social and video
- Reconcile post/profile schema before feed, discovery, follows, likes, comments/replies, reposts, saves, hashtags, and creator profiles.
- Implement private media upload/delivery, captions, video metadata, moderation, and resilient feed pagination.
- Acceptance: ownership, visibility, media privacy, and cross-user authorization tests.

### E — Messaging, notifications, creator tools
- Complete conversations, messages, attachments, read state, notification persistence/delivery, push registration, creator analytics.
- Acceptance: membership denial, sender spoofing, duplicate delivery, push ownership, and analytics authorization tests.

### F — LIVE and finance
- Implement real provider-backed LIVE tokens and publish/subscribe flows; a room database record alone is not a live stream.
- Reconcile finance operations with `loopit_finance`; immutable ledger, non-negative balances, server-owned prices, idempotent payment events, and verified payout settlement.
- Do not invent wallet asset codes or create wallets before the product policy is approved.
- Acceptance: concurrency, replay, ledger reconciliation, insufficient funds, withdrawal state transitions, and provider verification tests.

### G — Admin, security, performance, accessibility
- Implement role/permission model, reporting/moderation workflows, abuse controls, observability, accessibility, and load/performance tests.
- Acceptance: authorization matrix and security regression suite.

### H — Web/mobile verification
- Complete responsive web and native iOS/Android experiences against the shared API.
- Run web production build, mobile typecheck/lint, Expo exports, and native build checks where toolchains/credentials permit.
- Clearly distinguish JS export from signed native device build.

### I — Release readiness
- Update operational, privacy, terms, incident response, backup/restore, store listing, and release documentation.
- No deployment, app-store submission, or production cutover without separate approval.

## 5. Decisions and blockers carried forward

- Production web hostname and callback URLs are owner decisions; no domain is assumed and no live redirect allow-list is changed.
- Production Supabase Auth settings remain unverified. Read-only configuration review is required; do not claim live authentication is verified.
- Wallet asset code(s) and initial wallet provisioning policy remain product decisions. No currency is assumed and no wallet is created.
- The unresolved `public."LOOPIT WALLET "` legacy artifact must be inspected before wallet migration design is finalized.
- Manual legacy-claim reviewers and the second authorized financial reviewer must be designated. Evidence review must follow the existing claim specification.
- No staging branch creation or compute spend is authorized by this build instruction.
- No production SQL/data changes, Auth changes, RLS/Storage changes, deployment, store submission, or merge to `main`.

## 6. Verification limitations at audit time

- GitHub's repository API provided the complete tree and source file contents.
- A local Git clone could not be established because the execution environment could not resolve `github.com`; therefore no current-branch npm test/build commands were run during this audit.
- No dependencies were installed and no lockfile was modified.
- No Supabase or provider settings were changed or queried beyond the previously documented read-only findings.

## 7. Preserved history

The following commits and documentation remain part of the authorized branch history:

- Phase 0 baseline: `f9bd0628adefefdca8108f4386918c32dc4bf231`.
- Phase 1 Auth architecture / selective integration: `bbbced661bbafb79c418c8137b3bf302581f7f01`.
- Legacy claim specification: `a756941beb8de44badc222c190086a769fe9e4c6`.

This audit is a planning artifact only. It does not authorize production or staging operations.
