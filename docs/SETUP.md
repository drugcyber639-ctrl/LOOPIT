# LOOPIT Setup

## Prerequisites

- Node.js 20+
- Docker Desktop or Docker Engine
- Expo CLI
- EAS CLI for store builds
- A PostgreSQL database

## Development

1. Copy `.env.example` to `.env` and replace `JWT_SECRET` with a random value of at least 32 characters (for example, `openssl rand -hex 32`). The API refuses placeholder/weak JWT secrets.
2. Start PostgreSQL:
   ```bash
   docker compose up -d postgres
   ```
3. Install workspace dependencies:
   ```bash
   npm install
   ```
4. Apply the development database migrations:
   ```bash
   npm run migrate -w apps/api
   ```
5. Start the API:
   ```bash
   npm run dev -w apps/api
   ```
6. Start the web app:
   ```bash
   npm run dev:web
   ```
7. Start Expo:
   ```bash
   npm run dev:mobile
   ```

For a physical device, set `EXPO_PUBLIC_API_URL` to the LAN or public HTTPS URL of the API. Use HTTPS for production builds. Set `EXPO_PUBLIC_EAS_PROJECT_ID` to the actual EAS project ID before registering Expo push tokens.

## Database connection and migrations

- Keep `DATABASE_URL` server-side. Never place a PostgreSQL URL, database password, or service-role key in a browser or mobile environment variable.
- Local Docker PostgreSQL can use `DATABASE_SSL=false`. Supabase database hosts automatically use TLS with certificate verification. Set `DATABASE_SSL=true` for other remote PostgreSQL providers that require TLS.
- `DATABASE_POOL_MAX` controls the API pool size; keep it within the connection budget of the selected Supabase direct or pooler endpoint.
- The migration runner serializes concurrent runs, tracks each migration checksum, applies each file transactionally, and refuses to adopt existing LOOPIT tables without a migration baseline.
- The runner refuses Supabase-hosted database URLs unless `ALLOW_REMOTE_MIGRATIONS=true` is explicitly set for that invocation. Do not set it until the target schema has been reviewed, a backup has been verified, staging tests have passed, and the owner has approved the production change. This safeguard does not replace those checks.
- Never run migrations against a production URL from a local development shell. Do not reset or drop existing tables.

Stripe Checkout remains disabled unless `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_LIVEMODE`, `PUBLIC_APP_URL`, and a server-owned `STRIPE_COIN_PACKAGES` mapping are configured. Never enable live mode until Stripe webhook delivery and the configured price/coin package map have been verified.

Gift sending remains disabled unless product owners define `CREATOR_EARNINGS_CENTS_PER_COIN`. No default conversion or simulated recharge is applied.
