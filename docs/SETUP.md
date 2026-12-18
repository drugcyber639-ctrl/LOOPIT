# LOOPIT Setup

## Prerequisites

- Node.js 20+
- Docker Desktop or Docker Engine
- Expo CLI
- EAS CLI for store builds
- A production PostgreSQL database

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

Stripe Checkout remains disabled unless `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_LIVEMODE`, `PUBLIC_APP_URL`, and a server-owned `STRIPE_COIN_PACKAGES` mapping are configured. Never enable live mode until Stripe webhook delivery and the configured price/coin package map have been verified.

Gift sending remains disabled unless product owners define `CREATOR_EARNINGS_CENTS_PER_COIN`. No default conversion or simulated recharge is applied.

## Database safety

Migrations only execute against `DATABASE_URL`. The Docker database is isolated from production. Never set a production URL in local Docker commands. Before production migration, create a verified database backup and apply migrations during a maintenance window.
