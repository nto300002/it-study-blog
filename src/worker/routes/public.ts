import { Hono } from "hono";
import type { PostExportPayload } from "../../shared/types";
import type { AppVariables } from "../lib/auth";
import { getAuthSession } from "../lib/auth";
import { getPostDetailBySlug, getPublicSettings, queryPosts } from "../lib/posts";

export const publicRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

function buildCombinedMarkdown(
  meta: {
    title: string;
    description: string;
    url: string;
    tags: string[];
    total_pages: number;
    published_at: string | null;
    updated_at: string;
    has_pdf: boolean;
    pdf_url: string | null;
  },
  pages: Array<{ page_number: number; markdown_content: string }>
): string {
  const escapeYaml = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const frontmatterLines = [
    "---",
    `title: ${escapeYaml(meta.title)}`,
    ...(meta.description ? [`description: ${escapeYaml(meta.description)}`] : []),
    `url: ${escapeYaml(meta.url)}`,
    `tags: [${meta.tags.map(escapeYaml).join(", ")}]`,
    `total_pages: ${meta.total_pages}`,
    ...(meta.published_at ? [`published_at: ${escapeYaml(meta.published_at)}`] : []),
    `updated_at: ${escapeYaml(meta.updated_at)}`,
    ...(meta.has_pdf && meta.pdf_url ? [`slides_pdf_url: ${escapeYaml(meta.pdf_url)}`] : []),
    "---",
  ];

  const bodySections: string[] = [
    `# ${meta.title}`,
    ...(meta.description ? ["", `> ${meta.description}`] : []),
  ];

  const pageMap = new Map(pages.map((p) => [p.page_number, p.markdown_content]));
  const maxPage = Math.max(
    meta.total_pages,
    ...pages.map((p) => p.page_number),
    0
  );

  for (let p = 1; p <= maxPage; p++) {
    const content = (pageMap.get(p) ?? "").trim();
    if (!content) continue;
    bodySections.push("", "---", "", `## Page ${p}`, "", content);
  }

  return `${frontmatterLines.join("\n")}\n\n${bodySections.join("\n")}\n`;
}

async function loadPostExportPayload(
  db: D1Database,
  slug: string,
  origin: string,
  includeDrafts: boolean
): Promise<PostExportPayload | null> {
  const post = await getPostDetailBySlug(db, slug, includeDrafts);
  if (!post) return null;

  const [pagesRes, assetsRes] = await Promise.all([
    db
      .prepare(
        `SELECT page_number, markdown_content, updated_at
         FROM post_pages
         WHERE post_id = ?
         ORDER BY page_number ASC`
      )
      .bind(post.id)
      .all<{ page_number: number; markdown_content: string; updated_at: string }>(),
    db
      .prepare(
        `SELECT id, mime_type, size_bytes
         FROM post_assets
         WHERE post_id = ? AND kind = 'image'
         ORDER BY created_at ASC`
      )
      .bind(post.id)
      .all<{ id: string; mime_type: string; size_bytes: number }>(),
  ]);

  const url = `${origin}/posts/${encodeURIComponent(post.slug)}`;
  const pdfUrl = post.has_pdf ? `${origin}/api/posts/${encodeURIComponent(post.slug)}/file` : null;
  const combinedMarkdown = buildCombinedMarkdown(
    {
      title: post.title,
      description: post.description,
      url,
      tags: post.tags,
      total_pages: post.total_pages,
      published_at: post.published_at,
      updated_at: post.updated_at,
      has_pdf: post.has_pdf,
      pdf_url: pdfUrl,
    },
    pagesRes.results
  );

  return {
    slug: post.slug,
    title: post.title,
    description: post.description,
    tags: post.tags,
    total_pages: post.total_pages,
    status: post.status,
    published_at: post.published_at,
    updated_at: post.updated_at,
    url,
    has_pdf: post.has_pdf,
    original_filename: post.original_filename,
    pages: pagesRes.results,
    assets: assetsRes.results,
    combined_markdown: combinedMarkdown,
  };
}

publicRoutes.get("/settings/public", async (c) => {
  const settings = await getPublicSettings(c.env.DB);
  return c.json(settings);
});

publicRoutes.get("/posts", async (c) => {
  const q = c.req.query("q") || "";
  const tag = c.req.query("tag") || "";
  const page = Number.parseInt(c.req.query("page") || "1", 10) || 1;
  const limit = Number.parseInt(c.req.query("limit") || "20", 10) || 20;

  const data = await queryPosts(c.env.DB, {
    includeDrafts: false,
    q,
    tag,
    page,
    limit,
  });

  return c.json(data);
});

publicRoutes.get("/posts/:slug", async (c) => {
  const slug = c.req.param("slug");
  const auth = await getAuthSession(c);
  const post = await getPostDetailBySlug(c.env.DB, slug, Boolean(auth));
  if (!post) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.json(post);
});

publicRoutes.get("/posts/:slug/export", async (c) => {
  const slug = c.req.param("slug");
  const auth = await getAuthSession(c);
  const origin = new URL(c.req.url).origin;
  const payload = await loadPostExportPayload(c.env.DB, slug, origin, Boolean(auth));
  if (!payload) {
    return c.json({ error: "Not found" }, 404);
  }
  return c.json(payload);
});

publicRoutes.get("/posts/:slug/export.md", async (c) => {
  const slug = c.req.param("slug");
  const auth = await getAuthSession(c);
  const origin = new URL(c.req.url).origin;
  const payload = await loadPostExportPayload(c.env.DB, slug, origin, Boolean(auth));
  if (!payload) {
    return c.json({ error: "Not found" }, 404);
  }

  const headers = new Headers();
  headers.set("Content-Type", "text/markdown; charset=utf-8");
  headers.set(
    "Cache-Control",
    payload.status === "published" ? "public, max-age=120" : "no-store"
  );
  if (c.req.query("download") === "1") {
    headers.set("Content-Disposition", `attachment; filename="${encodeURIComponent(payload.slug)}.md"`);
  }

  return new Response(payload.combined_markdown, { status: 200, headers });
});

publicRoutes.get("/posts/:slug/pages/:pageNumber", async (c) => {
  const slug = c.req.param("slug");
  const pageNumber = Number.parseInt(c.req.param("pageNumber"), 10);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    return c.json({ error: "Invalid page number" }, 400);
  }

  const auth = await getAuthSession(c);
  const post = await c.env.DB.prepare(
    `SELECT id, status FROM posts WHERE slug = ? LIMIT 1`
  )
    .bind(slug)
    .first<{ id: string; status: string }>();

  if (!post || (post.status !== "published" && !auth)) {
    return c.json({ error: "Not found" }, 404);
  }

  const page = await c.env.DB.prepare(
    `SELECT page_number, markdown_content, updated_at
     FROM post_pages
     WHERE post_id = ? AND page_number = ?
     LIMIT 1`
  )
    .bind(post.id, pageNumber)
    .first<{ page_number: number; markdown_content: string; updated_at: string }>();

  return c.json({
    page_number: pageNumber,
    markdown_content: page?.markdown_content ?? "",
    updated_at: page?.updated_at ?? null,
  });
});

publicRoutes.get("/posts/:slug/file", async (c) => {
  const slug = c.req.param("slug");
  const auth = await getAuthSession(c);

  const post = await c.env.DB.prepare(
    `SELECT pdf_r2_key, original_filename, status FROM posts WHERE slug = ? LIMIT 1`
  )
    .bind(slug)
    .first<{ pdf_r2_key: string | null; original_filename: string | null; status: string }>();

  if (!post || !post.pdf_r2_key || (post.status !== "published" && !auth)) {
    return c.json({ error: "Not found" }, 404);
  }

  const rangeHeader = c.req.header("range");
  let r2Range: R2Range | undefined;
  let rangeStart = 0;
  let rangeEnd: number | undefined;

  if (rangeHeader) {
    const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      rangeStart = Number.parseInt(match[1], 10);
      if (match[2]) {
        rangeEnd = Number.parseInt(match[2], 10);
        if (rangeEnd >= rangeStart) {
          r2Range = { offset: rangeStart, length: rangeEnd - rangeStart + 1 };
        }
      } else {
        r2Range = { offset: rangeStart };
      }
    }
  }

  const object = await c.env.BUCKET.get(post.pdf_r2_key, r2Range ? { range: r2Range } : undefined);
  if (!object) {
    return c.json({ error: "PDF object not found in storage" }, 404);
  }

  const headers = new Headers();
  headers.set("Content-Type", "application/pdf");
  headers.set("Accept-Ranges", "bytes");
  headers.set("ETag", object.httpEtag);
  headers.set(
    "Cache-Control",
    post.status === "published" ? "public, max-age=300, stale-while-revalidate=600" : "no-store"
  );
  headers.set("Content-Disposition", `inline; filename="${encodeURIComponent(post.original_filename || `${slug}.pdf`)}"`);

  if (r2Range && object.range && "offset" in object.range) {
    const start = object.range.offset ?? rangeStart;
    const length = object.range.length ?? object.size - start;
    const end = start + length - 1;
    headers.set("Content-Range", `bytes ${start}-${end}/${object.size}`);
    headers.set("Content-Length", String(length));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
});

publicRoutes.get("/assets/:id", async (c) => {
  const id = c.req.param("id");
  const auth = await getAuthSession(c);

  const asset = await c.env.DB.prepare(
    `SELECT a.r2_key, a.mime_type, p.status
     FROM post_assets a
     INNER JOIN posts p ON p.id = a.post_id
     WHERE a.id = ?
     LIMIT 1`
  )
    .bind(id)
    .first<{ r2_key: string; mime_type: string; status: string }>();

  if (!asset || (asset.status !== "published" && !auth)) {
    return c.json({ error: "Not found" }, 404);
  }

  const object = await c.env.BUCKET.get(asset.r2_key);
  if (!object) {
    return c.json({ error: "Asset not found in storage" }, 404);
  }

  const headers = new Headers();
  headers.set("Content-Type", asset.mime_type);
  headers.set("ETag", object.httpEtag);
  headers.set(
    "Cache-Control",
    asset.status === "published" ? "public, max-age=86400" : "no-store"
  );
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { status: 200, headers });
});
