# Private preview against the real backend

Runs in GitHub Codespaces. Nothing is published or deployed; the forwarded port is private to you.
It uses the **live** database: accounts, comments and posts you create are real records.

1. GitHub > Settings > Codespaces > Secrets, give this repository:
   - `DATABASE_URL`: Supabase dashboard > Connect > **Session pooler** string, with your database password.
   - `DATABASE_SSL_CA`: Supabase dashboard > Database settings > SSL certificate, the whole file.
2. In Supabase Dashboard > Authentication > URL Configuration:
   - Set **Site URL** to the stable public app origin (not the callback path).
   - Add `http://localhost:5173/auth/callback` to **Redirect URLs** for local development.
   - For Codespaces, add the exact forwarded callback `https://<CODESPACE_NAME>-5173.<GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN>/auth/callback` (or a narrowly scoped wildcard supported by your Codespaces domain). Add the same callback for confirmation and recovery; a generated Codespaces URL is not automatically allow-listed.
   - Ensure `SUPABASE_WEB_REDIRECT_URL` and `SUPABASE_WEB_RECOVERY_REDIRECT_URL` exactly match an allowed callback URL, including scheme, host, port, and path.
3. On the repository, Code > Codespaces > create one on `phase2/security-supabase-foundation`.
4. In its terminal: `npm run preview:live`, then open port 5173.

Never paste these values into chat, issues or commits.

Register with a **new** email. The seven older profiles are not linked to Supabase Auth and are not claimed automatically.

## Photo and video uploads

Uploads are disabled by default and remain disabled for this preview. `MEDIA_UPLOADS_ENABLED=false` is an independent server-side hard stop; do not change it to `true` without explicit owner approval. The post-media schema migration is not applied, and no upload bucket attestation is inferred from the presence of a secret key. No media upload is required to test authentication or text posts.

## Likes and follows

Off until `001_social_likes_follows.sql` is approved and applied; then `SOCIAL_FEATURES_ENABLED=true`.
