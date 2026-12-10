import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { PDFDocument } from "pdf-lib";

const DB_NAME = "tech-study-blog-db";
const BUCKET_NAME = "tech-study-blog-bucket";
const CONTENT_DIR = path.resolve(process.cwd(), "content");

const args = process.argv.slice(2);
const isRemote = args.includes("--remote");
const targetFlag = isRemote ? "--remote" : "--local";
const slugFilterArg = args.find((a) => a.startsWith("--slug="));
const slugFilter = slugFilterArg ? slugFilterArg.split("=").slice(1).join("=").trim() : null;

function escapeSql(value) {
  return String(value).replace(/'/g, "''");
}

function sqlVal(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${escapeSql(value)}'`;
}

function runWranglerD1Query(sql) {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", DB_NAME, targetFlag, "--json", "--command", sql],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) && parsed[0]?.results ? parsed[0].results : [];
}

function runWranglerD1File(filePath) {
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", DB_NAME, targetFlag, "--file", filePath],
    { stdio: "inherit" }
  );
}

function uploadToR2(r2Key, localFilePath, contentType) {
  const r2Args = [
    "wrangler",
    "r2",
    "object",
    "put",
    `${BUCKET_NAME}/${r2Key}`,
    "--file",
    localFilePath,
    "--content-type",
    contentType,
    targetFlag,
  ];
  execFileSync("npx", r2Args, { stdio: "inherit" });
}

function naturalSort(a, b) {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

async function buildMergedPdf(slideFiles) {
  const mergedPdf = await PDFDocument.create();
  const hasher = crypto.createHash("sha256");

  for (const filePath of slideFiles) {
    const bytes = fs.readFileSync(filePath);
    hasher.update(path.basename(filePath));
    hasher.update(bytes);

    const ext = path.extname(filePath).toLowerCase();
    if (ext === ".pdf") {
      const srcPdf = await PDFDocument.load(bytes);
      const copied = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
      for (const page of copied) {
        mergedPdf.addPage(page);
      }
    } else if (ext === ".jpg" || ext === ".jpeg" || ext === ".png") {
      const embedded =
        ext === ".png" ? await mergedPdf.embedPng(bytes) : await mergedPdf.embedJpg(bytes);
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(embedded.width, embedded.height, 1));
      const width = Math.max(1, embedded.width * scale);
      const height = Math.max(1, embedded.height * scale);
      const page = mergedPdf.addPage([width, height]);
      page.drawImage(embedded, { x: 0, y: 0, width, height });
    }
  }

  const totalPages = mergedPdf.getPageCount();
  if (totalPages === 0) {
    return null;
  }

  const pdfBytes = await mergedPdf.save();
  const contentHash = hasher.digest("hex").slice(0, 12);
  return {
    pdfBytes: Buffer.from(pdfBytes),
    totalPages,
    contentHash,
  };
}

function readOptionalMeta(postDir) {
  const metaPath = path.join(postDir, "meta.json");
  if (!fs.existsSync(metaPath)) return null;
  const raw = fs.readFileSync(metaPath, "utf8");
  return JSON.parse(raw);
}

function readOptionalPages(postDir) {
  const pagesDir = path.join(postDir, "pages");
  if (!fs.existsSync(pagesDir) || !fs.statSync(pagesDir).isDirectory()) return [];

  const entries = fs.readdirSync(pagesDir).filter((f) => f.toLowerCase().endsWith(".md"));
  entries.sort(naturalSort);

  const pages = [];
  for (const filename of entries) {
    const match = /^(\d+)/.exec(filename);
    if (!match) continue;
    const pageNumber = Number.parseInt(match[1], 10);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) continue;
    const content = fs.readFileSync(path.join(pagesDir, filename), "utf8");
    pages.push({ pageNumber, content });
  }
  return pages;
}

async function syncPostDir(slug, postDir, tmpDir) {
  console.log(`\n=== Syncing content/${slug} (${targetFlag}) ===`);

  const meta = readOptionalMeta(postDir);
  const allFiles = fs
    .readdirSync(postDir)
    .filter((name) => {
      const full = path.join(postDir, name);
      if (!fs.statSync(full).isFile()) return false;
      const ext = path.extname(name).toLowerCase();
      return ext === ".pdf" || ext === ".jpg" || ext === ".jpeg" || ext === ".png";
    })
    .sort(naturalSort)
    .map((name) => path.join(postDir, name));

  const mdPages = readOptionalPages(postDir);

  if (!meta && allFiles.length === 0 && mdPages.length === 0) {
    console.log(`Skipping '${slug}': no meta.json, slides, or markdown pages found.`);
    return;
  }

  // Check if post already exists in D1
  const existingRows = runWranglerD1Query(
    `SELECT id, title, description, pdf_r2_key, thumbnail_asset_id, total_pages, status, published_at
     FROM posts WHERE slug = ${sqlVal(slug)} LIMIT 1;`
  );
  const existing = existingRows[0] || null;
  const postId = existing ? existing.id : crypto.randomUUID();

  // Merge PDF + JPEG/PNG slides if present
  let pdfR2Key = existing ? existing.pdf_r2_key : null;
  let totalPages = existing ? existing.total_pages : 0;
  let fileSizeBytes = 0;
  let originalFilename = `${slug}.pdf`;
  let newThumbAsset = null;

  if (allFiles.length > 0) {
    const merged = await buildMergedPdf(allFiles);
    if (merged) {
      const targetPdfKey = `posts/${postId}/sync-${merged.contentHash}.pdf`;
      totalPages = merged.totalPages;
      fileSizeBytes = merged.pdfBytes.length;

      if (pdfR2Key !== targetPdfKey) {
        const tmpPdfPath = path.join(tmpDir, `${slug}-${merged.contentHash}.pdf`);
        fs.writeFileSync(tmpPdfPath, merged.pdfBytes);
        console.log(`Uploading merged PDF (${merged.totalPages} pages, ${fileSizeBytes} bytes) -> ${targetPdfKey}`);
        uploadToR2(targetPdfKey, tmpPdfPath, "application/pdf");
        pdfR2Key = targetPdfKey;

        // If first slide is JPEG/PNG, also upload it as thumbnail automatically
        const firstExt = path.extname(allFiles[0]).toLowerCase();
        if (firstExt === ".jpg" || firstExt === ".jpeg" || firstExt === ".png") {
          const thumbMime = firstExt === ".png" ? "image/png" : "image/jpeg";
          const thumbExt = firstExt === ".png" ? "png" : "jpg";
          const thumbId = crypto.randomUUID();
          const thumbKey = `posts/${postId}/thumb-sync-${merged.contentHash}.${thumbExt}`;
          const thumbBytes = fs.statSync(allFiles[0]).size;
          console.log(`Uploading first image as thumbnail -> ${thumbKey}`);
          uploadToR2(thumbKey, allFiles[0], thumbMime);
          newThumbAsset = { id: thumbId, r2Key: thumbKey, mime: thumbMime, size: thumbBytes };
        }
      } else {
        console.log(`Slides unchanged (hash: ${merged.contentHash}); skipping R2 upload.`);
      }
    }
  }

  // Build non-destructive SQL statements
  const sqlLines = ["PRAGMA foreign_keys = ON;"];

  if (!existing) {
    const title = (meta?.title && String(meta.title).trim()) || slug;
    const description = (meta?.description && String(meta.description).trim()) || "";
    const status = meta?.status === "published" ? "published" : "draft";
    const publishedAt = status === "published" ? "datetime('now')" : "NULL";

    sqlLines.push(
      `INSERT INTO posts (id, slug, title, description, pdf_r2_key, original_filename, file_size_bytes, thumbnail_asset_id, total_pages, status, published_at, created_at, updated_at)
       VALUES (${sqlVal(postId)}, ${sqlVal(slug)}, ${sqlVal(title)}, ${sqlVal(description)}, ${sqlVal(pdfR2Key)}, ${sqlVal(allFiles.length > 0 ? originalFilename : null)}, ${fileSizeBytes}, ${sqlVal(newThumbAsset?.id ?? null)}, ${totalPages}, ${sqlVal(status)}, ${publishedAt}, datetime('now'), datetime('now'));`
    );
  } else {
    const updates = [];
    if (meta && typeof meta.title === "string" && meta.title.trim()) {
      updates.push(`title = ${sqlVal(meta.title.trim())}`);
    }
    if (meta && typeof meta.description === "string") {
      updates.push(`description = ${sqlVal(meta.description.trim())}`);
    }
    if (meta && (meta.status === "draft" || meta.status === "published")) {
      updates.push(`status = ${sqlVal(meta.status)}`);
      if (meta.status === "published" && !existing.published_at) {
        updates.push(`published_at = datetime('now')`);
      }
    }
    if (allFiles.length > 0 && pdfR2Key) {
      updates.push(`pdf_r2_key = ${sqlVal(pdfR2Key)}`);
      updates.push(`original_filename = ${sqlVal(originalFilename)}`);
      if (fileSizeBytes > 0) updates.push(`file_size_bytes = ${fileSizeBytes}`);
      updates.push(`total_pages = ${totalPages}`);
    }
    if (newThumbAsset) {
      updates.push(`thumbnail_asset_id = ${sqlVal(newThumbAsset.id)}`);
    }
    if (updates.length > 0) {
      updates.push(`updated_at = datetime('now')`);
      sqlLines.push(`UPDATE posts SET ${updates.join(", ")} WHERE id = ${sqlVal(postId)};`);
    }
  }

  if (newThumbAsset) {
    sqlLines.push(
      `DELETE FROM post_assets WHERE post_id = ${sqlVal(postId)} AND kind = 'thumbnail';`
    );
    sqlLines.push(
      `INSERT INTO post_assets (id, post_id, kind, r2_key, mime_type, size_bytes, created_at)
       VALUES (${sqlVal(newThumbAsset.id)}, ${sqlVal(postId)}, 'thumbnail', ${sqlVal(newThumbAsset.r2Key)}, ${sqlVal(newThumbAsset.mime)}, ${newThumbAsset.size}, datetime('now'));`
    );
  }

  // Sync tags ONLY if meta.json explicitly defines tags
  if (meta && Array.isArray(meta.tags)) {
    const normalizedTags = Array.from(
      new Set(meta.tags.map((t) => String(t).trim()).filter((t) => t.length > 0 && t.length <= 40))
    );
    sqlLines.push(`DELETE FROM post_tags WHERE post_id = ${sqlVal(postId)};`);
    for (const tagName of normalizedTags) {
      const tagId = crypto.randomUUID();
      sqlLines.push(`INSERT OR IGNORE INTO tags (id, name) VALUES (${sqlVal(tagId)}, ${sqlVal(tagName)});`);
      sqlLines.push(
        `INSERT OR IGNORE INTO post_tags (post_id, tag_id)
         SELECT ${sqlVal(postId)}, id FROM tags WHERE name = ${sqlVal(tagName)};`
      );
    }
  }

  // Sync Markdown pages ONLY for .md files explicitly present in content/<slug>/pages/
  // Pages edited in the web app without a corresponding GitHub .md file are NEVER overwritten or deleted.
  for (const p of mdPages) {
    sqlLines.push(
      `INSERT INTO post_pages (id, post_id, page_number, markdown_content, updated_at)
       VALUES (${sqlVal(crypto.randomUUID())}, ${sqlVal(postId)}, ${p.pageNumber}, ${sqlVal(p.content)}, datetime('now'))
       ON CONFLICT(post_id, page_number) DO UPDATE SET
         markdown_content = excluded.markdown_content,
         updated_at = datetime('now');`
    );
  }

  const sqlFile = path.join(tmpDir, `${slug}.sql`);
  fs.writeFileSync(sqlFile, sqlLines.join("\n") + "\n", "utf8");
  runWranglerD1File(sqlFile);

  console.log(
    `Synced '${slug}' successfully (slides: ${allFiles.length} files / ${totalPages} pages, GitHub md pages: ${mdPages.length}).`
  );
}

async function main() {
  if (!fs.existsSync(CONTENT_DIR)) {
    console.log("No content/ directory found. Nothing to sync.");
    return;
  }

  const dirs = fs
    .readdirSync(CONTENT_DIR)
    .filter((name) => {
      if (name.startsWith(".") || name.startsWith("_")) return false;
      if (slugFilter && name !== slugFilter) return false;
      return fs.statSync(path.join(CONTENT_DIR, name)).isDirectory();
    })
    .sort(naturalSort);

  if (dirs.length === 0) {
    console.log("No post directories found under content/.");
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cyberdocs-sync-"));
  try {
    for (const slug of dirs) {
      await syncPostDir(slug, path.join(CONTENT_DIR, slug), tmpDir);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
