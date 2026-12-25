import { z } from "zod";

const uuid = z.string().uuid();

export async function countLikes(queryable, postIds) {
  if (!postIds.length) return new Map();
  const result = await queryable.query(
    "SELECT post_id,COUNT(*)::int AS count FROM public.likes WHERE post_id=ANY($1::uuid[]) GROUP BY post_id",
    [postIds]
  );
  return new Map(result.rows.map((row) => [row.post_id, row.count]));
}

export async function setLike(queryable, { postId, profileId, liked }) {
  const values = [uuid.parse(profileId), uuid.parse(postId)];
  const post = await queryable.query("SELECT 1 FROM public.posts WHERE id=$1 AND published=true", [values[1]]);
  if (!post.rows[0]) return null;
  await queryable.query(
    liked
      ? "INSERT INTO public.likes (user_id,post_id) VALUES ($1,$2) ON CONFLICT DO NOTHING"
      : "DELETE FROM public.likes WHERE user_id=$1 AND post_id=$2",
    values
  );
  const counts = await countLikes(queryable, [values[1]]);
  return { liked, likeCount: counts.get(values[1]) || 0 };
}

export async function setFollow(queryable, { targetId, profileId, following }) {
  const values = [uuid.parse(profileId), uuid.parse(targetId)];
  if (values[0] === values[1]) return { error: "self" };
  const target = await queryable.query("SELECT 1 FROM public.users WHERE id=$1", [values[1]]);
  if (!target.rows[0]) return { error: "missing" };
  await queryable.query(
    following
      ? "INSERT INTO public.follows (follower_id,following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING"
      : "DELETE FROM public.follows WHERE follower_id=$1 AND following_id=$2",
    values
  );
  return { following };
}

export async function viewerState(queryable, profileId) {
  const id = uuid.parse(profileId);
  const [likes, follows] = await Promise.all([
    queryable.query("SELECT post_id FROM public.likes WHERE user_id=$1", [id]),
    queryable.query("SELECT following_id FROM public.follows WHERE follower_id=$1", [id])
  ]);
  return {
    likedPostIds: likes.rows.map((row) => row.post_id),
    followingIds: follows.rows.map((row) => row.following_id)
  };
}

// Public profile: never selects email or auth_user_id.
export async function getPublicProfile(queryable, userId, { follows = false } = {}) {
  const id = uuid.parse(userId);
  const user = await queryable.query("SELECT id,name,created_at FROM public.users WHERE id=$1", [id]);
  if (!user.rows[0]) return null;
  const posts = await queryable.query(
    `SELECT id,title,body,created_at FROM public.posts
     WHERE author_id=$1 AND published=true ORDER BY created_at DESC,id DESC LIMIT 50`,
    [id]
  );
  const profile = { ...user.rows[0], posts: posts.rows };
  if (follows) {
    const counts = await queryable.query(
      `SELECT COUNT(*) FILTER (WHERE following_id=$1)::int AS followers,
              COUNT(*) FILTER (WHERE follower_id=$1)::int AS following
       FROM public.follows WHERE following_id=$1 OR follower_id=$1`,
      [id]
    );
    Object.assign(profile, counts.rows[0]);
  }
  return profile;
}

export async function search(queryable, term) {
  const q = z.string().trim().min(2).max(60).parse(term);
  const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const [users, posts] = await Promise.all([
    queryable.query("SELECT id,name FROM public.users WHERE name ILIKE $1 ORDER BY name,id LIMIT 20", [pattern]),
    queryable.query(
      `SELECT p.id,p.author_id,p.title,p.body,p.created_at,u.name AS author_name
       FROM public.posts p JOIN public.users u ON u.id=p.author_id
       WHERE p.published=true AND (p.title ILIKE $1 OR p.body ILIKE $1)
       ORDER BY p.created_at DESC,p.id DESC LIMIT 20`,
      [pattern]
    )
  ]);
  return { users: users.rows, posts: posts.rows };
}
