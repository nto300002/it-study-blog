import type { PostDetail, PostSummary, PublicSettings } from "../../shared/types";

export const DEFAULT_SETTINGS: PublicSettings = {
  site_title: "CYBER.DOCS // IT学習アーカイブ",
  site_subtitle: "PDFスライドとページ別Markdown解説で学ぶ技術ナレッジベース",
  author_name: "Admin Engineer",
  author_bio: "Cloudflare / Web / インフラ / システム設計の学習ログを記録しています。",
  github_url: "",
  x_url: "",
  default_layout: "split",
};

export async function getPublicSettings(db: D1Database): Promise<PublicSettings> {
  const { results } = await db
    .prepare(`SELECT key, value FROM site_settings`)
    .all<{ key: string; value: string }>();

  const map = new Map(results.map((r) => [r.key, r.value]));
  const layout = map.get("default_layout") === "stacked" ? "stacked" : "split";

  return {
    site_title: map.get("site_title") ?? DEFAULT_SETTINGS.site_title,
    site_subtitle: map.get("site_subtitle") ?? DEFAULT_SETTINGS.site_subtitle,
    author_name: map.get("author_name") ?? DEFAULT_SETTINGS.author_name,
    author_bio: map.get("author_bio") ?? DEFAULT_SETTINGS.author_bio,
    github_url: map.get("github_url") ?? DEFAULT_SETTINGS.github_url,
    x_url: map.get("x_url") ?? DEFAULT_SETTINGS.x_url,
    default_layout: layout,
  };
}

interface RawPostRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  pdf_r2_key: string | null;
  original_filename: string | null;
  file_size_bytes: number;
  thumbnail_asset_id: string | null;
  total_pages: number;
  status: "draft" | "published";
  published_at: string | null;
  created_at: string;
  updated_at: string;
  documented_pages_count?: number;
}

export async function getTagsByPostIds(db: D1Database, postIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (postIds.length === 0) return map;

  const placeholders = postIds.map(() => "?").join(", ");
  const { results } = await db
    .prepare(
      `SELECT pt.post_id, t.name
       FROM post_tags pt
       INNER JOIN tags t ON t.id = pt.tag_id
       WHERE pt.post_id IN (${placeholders})
       ORDER BY t.name ASC`
    )
    .bind(...postIds)
    .all<{ post_id: string; name: string }>();

  for (const row of results) {
    const list = map.get(row.post_id) ?? [];
    list.push(row.name);
    map.set(row.post_id, list);
  }
  return map;
}

export async function syncPostTags(db: D1Database, postId: string, tags: string[]): Promise<void> {
  const normalized = Array.from(
    new Set(
      tags
        .map((t) => t.trim())
        .filter((t) => t.length > 0 && t.length <= 40)
    )
  );

  await db.prepare(`DELETE FROM post_tags WHERE post_id = ?`).bind(postId).run();

  for (const name of normalized) {
    let tag = await db
      .prepare(`SELECT id FROM tags WHERE name = ?`)
      .bind(name)
      .first<{ id: string }>();

    if (!tag) {
      const tagId = crypto.randomUUID();
      await db.prepare(`INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)`).bind(tagId, name).run();
      tag = await db
        .prepare(`SELECT id FROM tags WHERE name = ?`)
        .bind(name)
        .first<{ id: string }>();
    }

    if (tag) {
      await db
        .prepare(`INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)`)
        .bind(postId, tag.id)
        .run();
    }
  }
}

function escapeFtsTrigramQuery(q: string): string {
  // Quote as phrase for safe trigram FTS5 MATCH
  return `"${q.replace(/"/g, '""')}"`;
}

export async function queryPosts(
  db: D1Database,
  options: {
    includeDrafts: boolean;
    q?: string;
    tag?: string;
    page?: number;
    limit?: number;
  }
): Promise<{ posts: PostSummary[]; total: number; allTags: string[] }> {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  const offset = (page - 1) * limit;
  const q = (options.q ?? "").trim();
  const tag = (options.tag ?? "").trim();

  const whereClauses: string[] = [];
  const binds: unknown[] = [];

  if (!options.includeDrafts) {
    whereClauses.push(`p.status = 'published'`);
  }

  if (tag) {
    whereClauses.push(
      `EXISTS (
        SELECT 1 FROM post_tags pt
        INNER JOIN tags t ON t.id = pt.tag_id
        WHERE pt.post_id = p.id AND t.name = ?
      )`
    );
    binds.push(tag);
  }

  if (q.length >= 3) {
    const ftsQuery = escapeFtsTrigramQuery(q);
    whereClauses.push(
      `(
        p.id IN (SELECT post_id FROM posts_fts WHERE posts_fts MATCH ?)
        OR p.id IN (SELECT post_id FROM post_pages_fts WHERE post_pages_fts MATCH ?)
      )`
    );
    binds.push(ftsQuery, ftsQuery);
  } else if (q.length > 0) {
    const likePattern = `%${q}%`;
    whereClauses.push(
      `(
        p.title LIKE ?
        OR p.description LIKE ?
        OR EXISTS (
          SELECT 1 FROM post_pages pp
          WHERE pp.post_id = p.id AND pp.markdown_content LIKE ?
        )
      )`
    );
    binds.push(likePattern, likePattern, likePattern);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";

  const countRow = await db
    .prepare(`SELECT COUNT(*) AS cnt FROM posts p ${whereSql}`)
    .bind(...binds)
    .first<{ cnt: number }>();

  const { results } = await db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM post_pages pp WHERE pp.post_id = p.id AND length(trim(pp.markdown_content)) > 0) AS documented_pages_count
       FROM posts p
       ${whereSql}
       ORDER BY COALESCE(p.published_at, p.created_at) DESC, p.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .bind(...binds, limit, offset)
    .all<RawPostRow>();

  const tagMap = await getTagsByPostIds(
    db,
    results.map((r) => r.id)
  );

  const posts: PostSummary[] = results.map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    description: r.description,
    thumbnail_asset_id: r.thumbnail_asset_id,
    total_pages: r.total_pages,
    status: r.status,
    published_at: r.published_at,
    created_at: r.created_at,
    updated_at: r.updated_at,
    tags: tagMap.get(r.id) ?? [],
    documented_pages_count: r.documented_pages_count ?? 0,
  }));

  const tagQuery = options.includeDrafts
    ? `SELECT DISTINCT t.name FROM tags t INNER JOIN post_tags pt ON pt.tag_id = t.id ORDER BY t.name ASC`
    : `SELECT DISTINCT t.name FROM tags t INNER JOIN post_tags pt ON pt.tag_id = t.id INNER JOIN posts p ON p.id = pt.post_id WHERE p.status = 'published' ORDER BY t.name ASC`;

  const allTagsResult = await db.prepare(tagQuery).all<{ name: string }>();

  return {
    posts,
    total: countRow?.cnt ?? 0,
    allTags: allTagsResult.results.map((t) => t.name),
  };
}

export async function getPostDetailBySlug(
  db: D1Database,
  slug: string,
  includeDrafts: boolean
): Promise<PostDetail | null> {
  const row = await db
    .prepare(
      `SELECT * FROM posts WHERE slug = ? ${includeDrafts ? "" : "AND status = 'published'"} LIMIT 1`
    )
    .bind(slug)
    .first<RawPostRow>();

  if (!row) return null;

  const [tagMap, pagesRes] = await Promise.all([
    getTagsByPostIds(db, [row.id]),
    db
      .prepare(
        `SELECT page_number FROM post_pages
         WHERE post_id = ? AND length(trim(markdown_content)) > 0
         ORDER BY page_number ASC`
      )
      .bind(row.id)
      .all<{ page_number: number }>(),
  ]);

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    thumbnail_asset_id: row.thumbnail_asset_id,
    total_pages: row.total_pages,
    status: row.status,
    published_at: row.published_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    original_filename: row.original_filename,
    file_size_bytes: row.file_size_bytes,
    has_pdf: Boolean(row.pdf_r2_key),
    tags: tagMap.get(row.id) ?? [],
    documented_pages: pagesRes.results.map((p) => p.page_number),
  };
}
