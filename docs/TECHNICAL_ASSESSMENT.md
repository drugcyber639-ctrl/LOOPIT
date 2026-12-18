# LOOPIT Technical Assessment

## Repository audit

The audited repository initially contained only `README.md`. It had no existing source, frontend, backend, database schema, authentication implementation, media service, deployment configuration, or payment integration. Consequently, there was no prior implementation or production database for this agent to preserve or migrate.

## Selected architecture

- **Mobile:** Expo / React Native / Expo Router for iOS and Android.
- **Web:** React / Vite, using the same API and session model.
- **Backend:** Express / Node.js REST and WebSocket API.
- **Database:** PostgreSQL; development is provided by Docker Compose and production can use managed PostgreSQL.
- **Authentication:** JWT bearer tokens, plus secure native storage through Expo SecureStore.
- **Media:** local-disk uploads with MIME/signature checks and quotas; S3/Supabase Storage is not connected yet.
- **Streaming:** LIVE room records only; no streaming provider or server-side token endpoint is implemented.
- **Payments:** Server-created Stripe Checkout sessions and verified webhook coin credits are available when configured. Native Apple/Google in-app purchases and payout-provider integration are not implemented.
- **Supabase:** no project connection or schema discovery has occurred. See `docs/SUPABASE_INTEGRATION_PLAN.md`.

## Shared data model

The repository migrations define users, posts, follows, likes, comments, messages, wallets, ledger entries, gifts, earnings, withdrawals, notifications, live rooms, and media uploads. Verification records are not yet modeled. This schema is not confirmed to match any existing Supabase project.

## Production safety

Migrations run only when the explicit migration command is invoked, but that command applies to whichever database `DATABASE_URL` names. It is not intrinsically restricted to development. Do not target production until the Supabase schema has been reviewed, the migration has passed staging and backup checks, and the owner has approved the production change.
