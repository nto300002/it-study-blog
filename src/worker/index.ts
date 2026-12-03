import { Hono } from "hono";
import { type AppVariables, csrfMiddleware, getAuthSession } from "./lib/auth";
import { getPostDetailBySlug, getPublicSettings } from "./lib/posts";
import { publicRoutes } from "./routes/public";
import { adminRoutes } from "./routes/admin";

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

// Global CSRF check for state-changing API requests
app.use("/api/*", csrfMiddleware);

// Mount API routes
app.route("/api", publicRoutes);
app.route("/api/admin", adminRoutes);

// Server-side guard for /admin/* HTML routes (except /admin/login)
app.get("/admin/*", async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path !== "/admin/login") {
    const auth = await getAuthSession(c);
    if (!auth) {
      return c.redirect("/admin/login", 302);
    }
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

// Dynamic OGP injection for /posts/:slug via HTMLRewriter
app.get("/posts/:slug", async (c) => {
  const slug = c.req.param("slug");
  const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
  const contentType = assetResponse.headers.get("content-type") || "";

  if (!contentType.includes("text/html")) {
    return assetResponse;
  }

  const [post, settings] = await Promise.all([
    getPostDetailBySlug(c.env.DB, slug, false),
    getPublicSettings(c.env.DB),
  ]);

  if (!post) {
    return assetResponse;
  }

  const origin = new URL(c.req.url).origin;
  const pageTitle = `${post.title} | ${settings.site_title}`;
  const description = post.description || settings.site_subtitle;
  const ogImage = post.thumbnail_asset_id ? `${origin}/api/assets/${post.thumbnail_asset_id}` : "";

  const escapeAttr = (v: string) =>
    v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const rewriter = new HTMLRewriter()
    .on("title", {
      element(el) {
        el.setInnerContent(pageTitle);
      },
    })
    .on("head", {
      element(el) {
        el.append(
          `<meta name="description" content="${escapeAttr(description)}" />` +
            `<meta property="og:type" content="article" />` +
            `<meta property="og:title" content="${escapeAttr(pageTitle)}" />` +
            `<meta property="og:description" content="${escapeAttr(description)}" />` +
            `<meta property="og:url" content="${escapeAttr(c.req.url)}" />` +
            (ogImage ? `<meta property="og:image" content="${escapeAttr(ogImage)}" />` : ""),
          { html: true }
        );
      },
    });

  return rewriter.transform(assetResponse);
});

// Fallback to static assets / SPA
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
