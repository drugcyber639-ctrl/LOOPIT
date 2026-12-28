import { randomUUID } from "node:crypto";

// Fails startup when media posts are enabled before live-migrations/002 is applied.
export async function assertMediaSchema(queryable) {
  await queryable.query("SELECT post_id,kind,bucket,object_path,content_type,size_bytes FROM public.post_media LIMIT 0");
}

export function slugify(title, id) {
  const stem = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${stem || "post"}-${id}`;
}

// Inserts the post and its media together, or neither. `media` must come from storage inspection.
export async function createPost(pool, { profileId, title, body, media = null }) {
  const id = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO public.posts (id,author_id,title,slug,body,published)
       VALUES ($1,$2,$3,$4,$5,true)
       RETURNING id,author_id,title,slug,body,published,created_at`,
      [id, profileId, title, slugify(title, id), body]
    );
    if (media) {
      await client.query(
        `INSERT INTO public.post_media (post_id,kind,bucket,object_path,content_type,size_bytes)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [id, media.kind, media.bucket, media.path, media.contentType, media.sizeBytes]
      );
    }
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// Adds media_url/media_type. A storage outage hides media but keeps the text feed working.
export async function attachMedia(queryable, storageApi, posts) {
  const blank = posts.map((post) => ({ ...post, media_url: null, media_type: null }));
  if (!storageApi || !posts.length) return blank;
  const { rows } = await queryable.query(
    "SELECT post_id,kind,bucket,object_path FROM public.post_media WHERE post_id=ANY($1::uuid[])",
    [posts.map((post) => post.id)]
  );
  const urls = new Map();
  try {
    for (const bucket of new Set(rows.map((row) => row.bucket))) {
      const paths = rows.filter((row) => row.bucket === bucket).map((row) => row.object_path);
      for (const [path, url] of await storageApi.createReadUrls(bucket, paths)) urls.set(`${bucket}/${path}`, url);
    }
  } catch (error) {
    console.error("Could not sign media URLs:", error.code || error.message);
    return blank;
  }
  const byPost = new Map(rows.map((row) => [row.post_id, row]));
  return blank.map((post) => {
    const media = byPost.get(post.id);
    const url = media && urls.get(`${media.bucket}/${media.object_path}`);
    return url ? { ...post, media_url: url, media_type: media.kind } : post;
  });
}
