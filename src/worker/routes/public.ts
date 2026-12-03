import { Hono } from "hono";
import type { AppVariables } from "../lib/auth";
import { getAuthSession } from "../lib/auth";
import { getPostDetailBySlug, getPublicSettings, queryPosts } from "../lib/posts";

export const publicRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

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
