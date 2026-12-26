# Private preview against the real backend

Runs in GitHub Codespaces. Nothing is published or deployed; the forwarded port is private to you.
It uses the **live** database: accounts, comments and posts you create are real records.

1. GitHub > Settings > Codespaces > Secrets, give this repository:
   - `DATABASE_URL`: Supabase dashboard > Connect > **Session pooler** string, with your database password.
   - `DATABASE_SSL_CA`: Supabase dashboard > Database settings > SSL certificate, the whole file.
2. On the repository, Code > Codespaces > create one on `phase2/security-supabase-foundation`.
3. In its terminal: `npm run preview:live`, then open port 5173.

Never paste these values into chat, issues or commits.

Register with a **new** email. The seven older profiles are not linked to Supabase Auth and are not claimed automatically.

## Photo and video posts

Off until `apps/api/live-migrations/002_post_media.sql` is approved and applied.
Then add the `SUPABASE_SECRET_KEY` secret and run `MEDIA_POSTS_ENABLED=true npm run preview:live`.
QuickTime (`.mov`) is rejected because the private video bucket accepts MP4 and WebM only.

## Likes and follows

Off until `001_social_likes_follows.sql` is approved and applied; then `SOCIAL_FEATURES_ENABLED=true`.
