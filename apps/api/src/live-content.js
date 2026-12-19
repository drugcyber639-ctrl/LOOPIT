import { z } from "zod";

const uuid = z.string().uuid();

export async function listPublishedPosts(queryable, { limit = 50 } = {}) {
  const pageSize = z.number().int().min(1).max(100).parse(limit);
  const result = await queryable.query(
    `SELECT p.id,p.author_id,p.title,p.slug,p.body,p.published,p.created_at,
            u.name AS author_name
     FROM public.posts p
     JOIN public.users u ON u.id=p.author_id
     WHERE p.published=true
     ORDER BY p.created_at DESC,p.id DESC
     LIMIT $1`,
    [pageSize]
  );
  return result.rows;
}

export async function listPostComments(queryable, postId, { limit = 100 } = {}) {
  const id = uuid.parse(postId);
  const pageSize = z.number().int().min(1).max(200).parse(limit);
  const result = await queryable.query(
    `SELECT c.id,c.post_id,c.author_id,c.body,c.created_at,u.name AS author_name
     FROM public.comments c
     JOIN public.users u ON u.id=c.author_id
     JOIN public.posts p ON p.id=c.post_id
     WHERE c.post_id=$1 AND p.published=true
     ORDER BY c.created_at ASC,c.id ASC
     LIMIT $2`,
    [id, pageSize]
  );
  return result.rows;
}

export async function createPostComment(queryable, { postId, profileId, body }) {
  const id = uuid.parse(postId);
  const authorId = uuid.parse(profileId);
  const commentBody = z.string().trim().min(1).max(2000).parse(body);
  const result = await queryable.query(
    `WITH inserted AS (
       INSERT INTO public.comments (id,post_id,author_id,body)
       SELECT gen_random_uuid(),p.id,$2,$3
       FROM public.posts p
       WHERE p.id=$1 AND p.published=true
       RETURNING id,post_id,author_id,body,created_at
     )
     SELECT i.id,i.post_id,i.author_id,i.body,i.created_at,u.name AS author_name
     FROM inserted i
     JOIN public.users u ON u.id=i.author_id`,
    [id, authorId, commentBody]
  );
  return result.rows[0] || null;
}
