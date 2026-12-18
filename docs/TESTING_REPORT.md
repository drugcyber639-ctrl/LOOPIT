# LOOPIT Testing Report

## Automated validation

- Web production build: passed.
- Expo web export: passed.
- API unit tests: passed (1 test).
- PostgreSQL migration: passed against local Docker PostgreSQL.
- API health endpoint: passed.
- Registration: passed; account `@bhadbhabiie` was created in the isolated development database.
- Authenticated `/api/me`: passed and returned the shared wallet.
- `/api/feed`: passed.

## Pending real-device validation

The following require physical iOS and Android devices plus production credentials:

- Camera and microphone recording.
- Push notification delivery.
- Background upload.
- Native LIVE publishing/subscribing and guest rooms.
- Apple and Google store billing and receipt validation.
- Store submissions and approval.

## Security and limitations

- This repository began with no existing source or database.
- No production database or account was migrated, replaced, or reset.
- Native LIVE room transport and native IAP are integration surfaces requiring LiveKit/Apple/Google credentials.
- Real Apple and Google signing, submission, and store approval cannot be completed without owner accounts.
