# Store Submission Checklist

## Apple iPhone

- Configure a unique Apple bundle ID: `com.loopit.app`.
- Replace the Expo project ID and signing values.
- Provide App Store privacy declarations and the hosted privacy policy and terms.
- Upload app icon, screenshots, description, support URL, and age rating.
- Use Apple in-app purchase for digital coin/gift purchases when distributed through iOS.
- Complete App Review account and moderation resources.
- Build with EAS after the production backend is on HTTPS.

## Android

- Configure the unique package: `com.loopit.app`.
- Replace signing values and create a Google Play upload key.
- Complete Play Console declarations, data safety, target audience, and store listing.
- Use Google Play Billing for digital goods.
- Upload feature graphics and screenshots.
- Build an Android App Bundle with EAS.

## Required external credentials

- Production PostgreSQL connection URL.
- Production JWT signing secret.
- S3-compatible storage credentials.
- S3 public/media CDN URL.
- LiveKit URL and API credentials.
- Expo push or FCM credentials.
- Apple Developer account and signing credentials.
- Google Play Console and signing credentials.
- Payment processor credentials and native IAP product IDs.
- Production domains and HTTPS certificate.
