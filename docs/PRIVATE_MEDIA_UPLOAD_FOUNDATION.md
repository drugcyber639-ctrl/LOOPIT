# Private media upload foundation

Status: branch-only implementation; not enabled against any hosted project.

## Implemented

- `apps/api/src/supabase-storage.js` creates non-upsert signed upload URLs through the Supabase Storage API.
- `POST /api/media/upload-intents` is mounted only when Supabase Auth is enabled and the private-bucket confirmation flag is explicitly true.
- The route requires the same server-verified Supabase identity middleware used by other protected API routes.
- The object path is derived from the verified Auth UUID and a server-generated UUID. Client-supplied owner/profile identifiers are ignored.
- Only MP4, WebM, and QuickTime MIME types are accepted. The declared file size is checked against the server configured limit; the bucket must independently enforce an equal or smaller hard maximum.
- Uploads are non-upsert. The service/secret key remains server-side and is never returned to clients.
- Signed URL destinations are checked to ensure they remain on the configured Supabase project origin.

## Required private bucket configuration (not performed)

Before enabling `SUPABASE_MEDIA_PRIVATE_BUCKET_CONFIRMED=true`, an operator must independently verify:

1. The configured bucket exists and is **private**.
2. The bucket maximum file size is set to `SUPABASE_MEDIA_MAX_FILE_BYTES` or lower.
3. The bucket allowed MIME types are restricted to the same video allow-list.
4. Storage object policies do not grant broad anonymous access or listing.
5. The API has a server-only Supabase secret key; no secret/service key is present in web or mobile build variables.

The confirmation flag is an explicit operator attestation, not an automated inspection of the hosted bucket. No bucket, policy, key, or project setting was created or changed by this branch work.

## Deliberate remaining block

The live `public.posts` table has no media object key, media type, processing state, or publication relationship. The current live schema therefore cannot safely attach a completed private upload to a published feed post. This branch adds the authorization/signing primitive and tests, but does not expose a client upload/publish flow or claim that video publishing works. A future isolated-schema design must introduce an auditable media-to-post relation, verify the uploaded object (size/type/ownership) server-side, and only then publish a post. No production migration is included.

## Verification

- Unit tests cover Auth-derived object ownership, server-only secret handling, invalid owner, MIME and size rejection, missing private-bucket attestation, and cross-origin URL rejection.
- API route tests cover verified identity requirement, ignoring client-supplied owner identifiers, and refusing unauthenticated intent creation.
- These tests require the current branch CI run to complete before they are considered passed.
