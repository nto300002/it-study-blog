import { strToU8, zipSync, type Zippable } from "fflate";
import type { PostExportPayload } from "../../shared/types";
import { apiFetch } from "./api";

function mimeToExt(mime: string): string {
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "bin";
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyPostMarkdown(slug: string): Promise<void> {
  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}/export.md`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    throw new Error(`Markdownの取得に失敗しました (HTTP ${res.status})`);
  }
  const text = await res.text();
  await navigator.clipboard.writeText(text);
}

export async function downloadPostMarkdown(slug: string): Promise<void> {
  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}/export.md?download=1`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    throw new Error(`Markdownのダウンロードに失敗しました (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  triggerDownload(blob, `${slug}.md`);
}

export async function downloadPostPdf(slug: string): Promise<void> {
  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}/file`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    throw new Error(`PDFのダウンロードに失敗しました (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  triggerDownload(blob, `${slug}.pdf`);
}

export async function downloadAiBundleZip(slug: string): Promise<void> {
  const payload = await apiFetch<PostExportPayload>(
    `/api/posts/${encodeURIComponent(slug)}/export`
  );

  const root = payload.slug;
  const files: Zippable = {};

  // Fetch attached images and rewrite /api/assets/:id links to local relative paths
  const assetPathMap = new Map<string, string>();
  for (const asset of payload.assets) {
    const ext = mimeToExt(asset.mime_type);
    const relPath = `assets/${asset.id}.${ext}`;
    const res = await fetch(`/api/assets/${encodeURIComponent(asset.id)}`, {
      credentials: "same-origin",
    });
    if (res.ok) {
      const bytes = new Uint8Array(await res.arrayBuffer());
      files[`${root}/${relPath}`] = [bytes, { level: 0 }];
      assetPathMap.set(asset.id, relPath);
    }
  }

  const rewriteAssetLinks = (md: string, prefix: string): string => {
    let result = md;
    for (const [assetId, relPath] of assetPathMap.entries()) {
      result = result.split(`/api/assets/${assetId}`).join(`${prefix}${relPath}`);
    }
    return result;
  };

  // README.md (combined AI-ready Markdown)
  const readmeMd = rewriteAssetLinks(payload.combined_markdown, "./");
  files[`${root}/README.md`] = [strToU8(readmeMd), { level: 6 }];

  // Individual pages/01.md, pages/02.md...
  const pageFilesManifest: Array<{ page_number: number; file: string; has_markdown: boolean }> = [];
  for (const page of payload.pages) {
    const trimmed = page.markdown_content.trim();
    if (!trimmed) continue;
    const fileName = `pages/${String(page.page_number).padStart(2, "0")}.md`;
    const pageMd = rewriteAssetLinks(page.markdown_content, "../");
    files[`${root}/${fileName}`] = [strToU8(pageMd), { level: 6 }];
    pageFilesManifest.push({
      page_number: page.page_number,
      file: fileName,
      has_markdown: true,
    });
  }

  // Slides PDF
  let includedPdf: string | null = null;
  if (payload.has_pdf) {
    const pdfRes = await fetch(`/api/posts/${encodeURIComponent(payload.slug)}/file`, {
      credentials: "same-origin",
    });
    if (pdfRes.ok) {
      const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
      files[`${root}/slides.pdf`] = [pdfBytes, { level: 0 }];
      includedPdf = "slides.pdf";
    }
  }

  // manifest.json for structured AI agent ingestion
  const manifest = {
    schema: "cyberdocs-ai-bundle/v1",
    exported_at: new Date().toISOString(),
    slug: payload.slug,
    title: payload.title,
    description: payload.description,
    url: payload.url,
    tags: payload.tags,
    total_pages: payload.total_pages,
    published_at: payload.published_at,
    updated_at: payload.updated_at,
    files: {
      readme: "README.md",
      slides_pdf: includedPdf,
      pages: pageFilesManifest,
      assets: Array.from(assetPathMap.values()),
    },
  };
  files[`${root}/manifest.json`] = [strToU8(JSON.stringify(manifest, null, 2) + "\n"), { level: 6 }];

  const zipped = zipSync(files);
  const blob = new Blob([new Uint8Array(zipped)], { type: "application/zip" });
  triggerDownload(blob, `${payload.slug}-ai-bundle.zip`);
}
