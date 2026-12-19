# LOOPIT Authentication Readiness and Legacy Account Claim Specification

**Status:** Review draft; implementation is blocked pending Auth configuration access, callback-domain decisions, and staging approval.
**Target branch:** `phase2/security-supabase-foundation`
**Production changes:** None authorized or performed.

## 1. Approved invariants

1. Preserve all seven existing unlinked legacy profiles and their associated content and relationships.
2. Never link a profile because its email matches a newly registered or verified Auth email.
3. Link only after independently verified ownership.
4. When historical contact ownership cannot be established, use documented manual evidence review.
5. If ownership remains unverified, leave the profile unclaimed.
6. Do not transfer content, wallets, creator earnings, payout destinations, or financial history without verified ownership.
7. Supabase Auth is the sole issuer of user identity and sessions for web, Android, and iOS.
8. Express and Socket.IO verify every presented access token with Supabase Auth and map the verified Auth UUID to the application profile server-side.
9. Protected application access requires a verified email. Financial actions remain server-authorized.
10. No production Auth configuration, database records, RLS, Storage policies, migrations, or deployments may be changed without separate approval.

## 2. Current live database facts

Read-only inspection of project `ddotwfribqyhoapebkxv` found:

- `public.users` has seven rows and columns `id uuid`, `name text`, `email text`, `created_at timestamptz`, and nullable `auth_user_id uuid`.
- All seven profiles have `auth_user_id IS NULL`.
- `auth_user_id` has a validated foreign key to `auth.users(id)` with `ON DELETE RESTRICT`, plus a validated unique constraint. PostgreSQL permits multiple NULL values, so the existing constraint already enforces one profile per non-null Auth identity.
- `public.users.email` is unique.
- `public.posts` and `public.comments` are present. The live schema is materially different from the API's historical migrations and expected runtime schema.
- The finance schema is `loopit_finance`, not the public schema assumed by older API code.
- `loopit_finance.wallets` requires `account_kind`, `asset_code`, and a non-null `user_id` for user wallets. Available and reserved units default to zero. A partial unique index enforces one user wallet per `(user_id, asset_code)`.
- The wallet, wallet ledger, and wallet transaction tables each currently contain zero rows.
- Wallet `asset_code` has no default. The schema does not establish which asset code(s) a new user must receive.
- The catalog also surfaced a separate table named `public.\"LOOPIT WALLET \"`. Its row count and relationship to the finance schema could not be verified because the follow-up read-only query failed with an upstream Stripe API 401. Treat it as an unresolved legacy wallet artifact and inspect it before finalizing wallet bootstrap or schema migration design.
- The production migration ledger currently reports no applied migrations. Do not apply the repository's historical migrations or `003_api_only_access.sql` to production without a separate schema reconciliation and approval.

The existing unique constraint on `auth_user_id` should be retained; no additional uniqueness migration is presently indicated.

## 3. Auth configuration and access gap

The connected Supabase project tools expose project metadata and database operations but do not expose the project's full Auth configuration. A read-only Management API capability with `auth_config_read` permission is required to retrieve the effective configuration.

Before implementation, record (with secrets redacted):

- Email provider enabled state.
- Confirm Email / email verification behavior.
- Allow unverified email sign-in setting, if present.
- Allow new signups and anonymous sign-in state.
- Site URL.
- Complete redirect URL allow-list.
- Email template callback behavior.
- SMTP delivery provider status (never store or publish SMTP credentials in this document).
- Session lifetime and refresh settings relevant to the rollout.

No Auth settings were changed. Actual production values remain unverified.

## 4. Callback URL proposal — not yet approved or allow-listed

The repository shows Vite's development server default at `http://localhost:5173`. The Expo app declares the scheme `loopit`, iOS bundle identifier `com.loopit.app`, and Android package `com.loopit.app`.

Proposed exact callback targets:

| Environment | Candidate URL | Status |
|---|---|---|
| Web development | `http://localhost:5173/auth/callback` | Proposed; verify route implementation |
| Mobile development build | `loopit://auth/callback` | Proposed; verify Expo Router callback route and native deep links |
| Web production | `https://<approved-production-host>/auth/callback` | Blocked: production hostname not supplied or verified |
| Mobile production | `loopit://auth/callback` | Proposed; confirm custom scheme policy or prefer verified HTTPS Universal Links / Android App Links |
| Preview deployments | No wildcard approved | Use exact preview URLs or a narrowly scoped provider pattern only after review |

The production Site URL must be the approved canonical web origin, not a guessed domain. A custom URI scheme can be claimed by another installed app; verified HTTPS app/universal links are preferable once LOOPIT controls and verifies a domain. Do not add broad wildcards to the production allow-list.

## 5. Legacy account claim specification

### 5.1 Claim states

- `unclaimed`: no verified claim is in progress; no Auth mapping exists.
- `requested`: a claimant has submitted a request; no account access or transfer is granted.
- `challenge_pending`: an eligible historical verified contact challenge has been issued.
- `manual_review`: no eligible verified contact exists or automated evidence is insufficient.
- `approved`: ownership evidence passed the required review; a one-time link operation may proceed.
- `rejected`: evidence failed or the claimant could not establish ownership.
- `expired`: the request or challenge expired.
- `linked`: the profile is linked to exactly one verified Auth identity.

State transitions must be audited. Rejected, expired, and unresolved claims leave the legacy profile unlinked and intact.

### 5.2 Historical verified-contact route

Use only a contact record whose ownership and association with the legacy profile can be independently substantiated from records that predate the claim. A plain email value in `public.users.email` is not proof.

1. The claimant creates and verifies a Supabase Auth identity.
2. The claimant explicitly requests a specific legacy profile claim.
3. The service checks whether an independently verified historical contact exists.
4. If eligible, issue a cryptographically random, single-use challenge to that historical contact. Store only a hash of the challenge; expire it after 15 minutes; rate-limit issuance and attempts.
5. The challenge proves current control of the pre-verified contact. The evidence that the contact was historically associated with the profile must be separately documented.
6. Require the claimant to authenticate as the same verified Auth user that initiated the request.
7. On successful verification, atomically link the profile only if `auth_user_id IS NULL` and the Auth UUID is not already mapped elsewhere.
8. Consume the challenge, record the reviewer/evidence references and immutable audit event, and notify the historical contact only if it is independently verified.

Email equality between the new Auth identity and legacy profile must never bypass these steps.

### 5.3 Manual evidence-review route

When historical contact ownership cannot be established:

- Route the request to a restricted manual-review queue.
- Require at least two independent evidence categories, including at least one credible record predating the claim and one current proof of control or authority.
- Candidate evidence may include original non-public transaction references, contemporaneous account-creation/support records, previously registered external identity control, or other account-specific records held by LOOPIT. Public profile details, display names, email equality, follower counts, and screenshots of public content alone are insufficient.
- For financial/creator accounts, require a second authorized reviewer and a separate finance ownership review before enabling payout or asset movement.
- Reviewers must not request passwords, recovery codes, private keys, or full payment-card details.
- Collect the minimum evidence necessary, restrict access, encrypt sensitive evidence at rest, record access, and apply a defined retention/deletion schedule.
- If the evidence is inconclusive, reject or leave the claim pending with the profile unclaimed. Do not make an exception for convenience.
- Provide an appeal path with a different reviewer. An appeal does not grant temporary account access.

### 5.4 Link operation and race protection

The final link operation must run in a single PostgreSQL transaction:

1. Lock the claim and target profile row.
2. Confirm the claim is approved, unexpired, and bound to the currently verified Auth UUID.
3. Confirm the target profile still has `auth_user_id IS NULL`.
4. Confirm no other profile maps to the same Auth UUID.
5. Update only `public.users.auth_user_id` and the claim/audit state required for the link.
6. Consume the challenge and commit.

The existing foreign key and unique constraint provide additional database-level enforcement. Any conflict aborts the transaction; no profile content or financial record is moved. Do not rewrite the legacy email, name, profile ID, posts, comments, or wallet ownership as part of linking.

### 5.5 Financial and content preservation

- A claim request must not expose private content, wallet information, or creator earnings.
- A profile remains unclaimed until evidence approval and atomic linking complete.
- No wallet balance, ledger entry, gift, withdrawal, creator earning, payout destination, or payment identity is copied or reassigned during claim.
- After linking, existing records remain attached to their existing application profile ID. Only the verified Auth identity mapping changes.
- Financial capabilities are enabled only after the financial subsystem's own server-side authorization and any required separate ownership checks.

## 6. New registration and profile bootstrap contract

1. Client creates the Auth identity through Supabase Auth.
2. Email confirmation is completed.
3. Client signs in and sends the access token to Express.
4. Express calls Supabase Auth `getUser(accessToken)`; it must fail closed if Auth cannot verify the token.
5. Express requires a non-null email confirmation timestamp from the verified Auth user record.
6. Express resolves `public.users.auth_user_id = verifiedAuthUser.id`. Never use client-supplied profile IDs, email matching, or editable user metadata for identity mapping.
7. If already mapped, return the existing profile.
8. If not mapped, check for an unlinked legacy profile with a colliding email. If one exists, return a generic claim-required response; do not link or overwrite it.
9. Otherwise create a new profile and required application bootstrap rows inside one PostgreSQL transaction. Use a server-generated profile UUID and server-validated fields.
10. Make retries safe using the unique Auth mapping and a transaction-scoped lock or equivalent conflict-safe insert. A concurrent retry must return the same profile.
11. If Auth signup succeeds but database bootstrap fails, leave the Auth identity intact and allow a safe retry; do not grant protected application access until bootstrap completes.

### Wallet bootstrap remains a product decision

The live finance wallet table can support an atomic zero-balance wallet insert, but the asset code is mandatory and has no default. The owner must specify the initial supported asset code(s) and confirm whether every new account receives one wallet per asset or a different provisioning policy. Until then, do not invent an asset code or insert a wallet. Once decided, profile and initial wallet rows should be created in the same database transaction, using the existing partial unique index to make retries safe.

## 7. Staging environment requirements

The Supabase project currently reports only its `main` branch. The connected tool quoted development-branch compute at **$0.01344 per hour** (approximately $0.32256 per 24 hours or $9.41 for 30 continuous days). Creating a branch requires explicit cost acceptance.

The project migration list is empty. A fresh Supabase development branch applies project migration history and does not copy production data; therefore, it will not automatically reproduce the current live schema. Before using it for integration tests:

1. Obtain explicit approval for the hourly branch cost.
2. Create the development branch only after approval.
3. Build a reviewed schema-only baseline from the live catalog, including constraints, indexes, functions, grants, RLS state, and storage metadata as needed.
4. Do not copy production user records, Auth users, secrets, storage objects, financial records, or provider credentials.
5. Seed synthetic test identities and synthetic profile/content/finance fixtures only.
6. Verify the staging schema against a captured read-only schema inventory.
7. Keep staging Auth redirect URLs and credentials separate from production.

No staging branch has been created.

## 8. Required decisions before implementation

- Provide the canonical web production hostname.
- Approve or replace the proposed mobile callback scheme; decide whether a verified HTTPS app/universal link domain is available.
- Provide read-only Management API access with `auth_config_read`, or confirm the Auth settings in the Dashboard.
- Approve the initial wallet asset code(s) and wallet provisioning policy.
- Approve the development branch cost of $0.01344/hour before branch creation.
- Confirm who may perform manual ownership reviews and second-level financial reviews.

## 9. Explicit stop conditions

Do not begin Auth code or migrations until the live Auth configuration has been reviewed, callback URLs and production domain are approved, the wallet policy is settled, and a schema-faithful staging environment is available.

Do not execute production SQL, change production Auth settings, modify production RLS or Storage policies, alter financial records, deploy, or merge into `main` without separate explicit approval.
