import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Save,
  Upload,
  ImagePlus,
  ExternalLink,
  AlertTriangle,
  Trash2,
  ArrowRightLeft,
  CheckCircle2,
  FilePlus2,
} from "lucide-react";
import { apiFetch, formatBytes } from "../lib/api";
import { appendFilesToPdf, extractPdfMetadataAndThumbnail } from "../lib/pdf";
import { PdfPageViewer } from "../components/PdfPageViewer";
import { MarkdownView } from "../components/MarkdownView";
import type { AdminPostDetail, PostStatus } from "../../shared/types";

export function AdminPostEditPage() {
  const { id } = useParams<{ id: string }>();

  const [post, setPost] = useState<AdminPostDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Metadata form state
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [status, setStatus] = useState<PostStatus>("draft");
  const [savingMeta, setSavingMeta] = useState(false);

  // PDF upload state
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [pdfVersion, setPdfVersion] = useState(0);

  // Page markdown editor state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageContents, setPageContents] = useState<Record<number, string>>({});
  const [editorTab, setEditorTab] = useState<"write" | "preview">("write");
  const [savingPage, setSavingPage] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Out-of-range page reorder state
  const [moveTargets, setMoveTargets] = useState<Record<number, string>>({});

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3000);
  };

  const loadPost = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<AdminPostDetail>(`/api/admin/posts/${id}`);
      setPost(data);
      setTitle(data.title);
      setSlug(data.slug);
      setDescription(data.description);
      setTagsText(data.tags.join(", "));
      setStatus(data.status);

      const map: Record<number, string> = {};
      for (const p of data.pages) {
        map[p.page_number] = p.markdown_content;
      }
      setPageContents(map);
    } catch (err) {
      setError(err instanceof Error ? err.message : "記事の読み込みに失敗しました");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadPost();
  }, [loadPost]);

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setSavingMeta(true);
    setError(null);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await apiFetch(`/api/admin/posts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, slug, description, tags, status }),
      });
      await loadPost();
      flashNotice("記事メタデータを保存しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleUploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    setUploadingPdf(true);
    setError(null);
    try {
      const { totalPages, thumbnailBlob } = await extractPdfMetadataAndThumbnail(file);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("total_pages", String(totalPages));
      if (thumbnailBlob) {
        formData.append("thumbnail", new File([thumbnailBlob], "thumb.webp", { type: "image/webp" }));
      }
      await apiFetch(`/api/admin/posts/${id}/file`, {
        method: "PUT",
        body: formData,
      });
      setPdfVersion((v) => v + 1);
      await loadPost();
      flashNotice(`PDFをアップロードしました（全 ${totalPages} ページ）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "PDFアップロードに失敗しました");
    } finally {
      setUploadingPdf(false);
      e.target.value = "";
    }
  };

  const handleAppendPages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !id || !post) return;
    setUploadingPdf(true);
    setError(null);
    try {
      const files = Array.from(fileList);
      const existingUrl = post.has_pdf
        ? `/api/posts/${encodeURIComponent(post.slug)}/file?v=${pdfVersion}`
        : null;
      const outputName = post.original_filename || `${post.slug}.pdf`;
      const { mergedFile, addedPages, totalPages, thumbnailBlob } = await appendFilesToPdf(
        existingUrl,
        files,
        outputName
      );

      const formData = new FormData();
      formData.append("file", mergedFile);
      formData.append("total_pages", String(totalPages));
      if (thumbnailBlob) {
        formData.append("thumbnail", new File([thumbnailBlob], "thumb.webp", { type: "image/webp" }));
      }
      await apiFetch(`/api/admin/posts/${id}/file`, {
        method: "PUT",
        body: formData,
      });
      setPdfVersion((v) => v + 1);
      await loadPost();
      setCurrentPage(totalPages - addedPages + 1);
      flashNotice(`${addedPages} ページを末尾に追加しました（全 ${totalPages} ページ）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ページの追加に失敗しました");
    } finally {
      setUploadingPdf(false);
      e.target.value = "";
    }
  };

  const handleSavePage = useCallback(async () => {
    if (!id) return;
    setSavingPage(true);
    setError(null);
    try {
      const content = pageContents[currentPage] ?? "";
      await apiFetch(`/api/admin/posts/${id}/pages/${currentPage}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markdown_content: content }),
      });
      await loadPost();
      flashNotice(`Page ${currentPage} の解説を保存しました`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ページ解説の保存に失敗しました");
    } finally {
      setSavingPage(false);
    }
  }, [id, currentPage, pageContents, loadPost]);

  // Ctrl/Cmd + S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSavePage();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSavePage]);

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !id) return;
    setUploadingImage(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("post_id", id);
      formData.append("file", file);
      const res = await apiFetch<{ id: string; url: string }>("/api/admin/assets", {
        method: "POST",
        body: formData,
      });
      const snippet = `\n![${file.name}](${res.url})\n`;
      setPageContents((prev) => ({
        ...prev,
        [currentPage]: (prev[currentPage] ?? "") + snippet,
      }));
      await loadPost();
      flashNotice("画像をアップロードし、Markdown に挿入しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "画像アップロードに失敗しました");
    } finally {
      setUploadingImage(false);
      e.target.value = "";
    }
  };

  const handleDeleteAsset = async (assetId: string) => {
    if (!window.confirm("この添付画像を R2 から削除しますか？")) return;
    try {
      await apiFetch(`/api/admin/assets/${assetId}`, { method: "DELETE" });
      await loadPost();
      flashNotice("アセットを削除しました");
    } catch (err) {
      setError(err instanceof Error ? err.message : "アセット削除に失敗しました");
    }
  };

  const handleReorderPage = async (fromPage: number, mode: "move" | "merge") => {
    if (!id) return;
    const toPage = Number.parseInt(moveTargets[fromPage] || "1", 10);
    if (!Number.isInteger(toPage) || toPage < 1) return;
    try {
      await apiFetch(`/api/admin/posts/${id}/pages/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from_page: fromPage, to_page: toPage, mode }),
      });
      await loadPost();
      flashNotice(`Page ${fromPage} を Page ${toPage} へ${mode === "merge" ? "統合" : "移動"}しました`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ページ移動に失敗しました");
    }
  };

  const handleDeletePageNote = async (pageNum: number) => {
    if (!id || !window.confirm(`Page ${pageNum} の解説を削除しますか？`)) return;
    try {
      await apiFetch(`/api/admin/posts/${id}/pages/${pageNum}`, { method: "DELETE" });
      await loadPost();
      flashNotice(`Page ${pageNum} の解説を削除しました`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "削除に失敗しました");
    }
  };

  if (loading && !post) {
    return <div className="p-8 text-center font-mono text-xs text-[#8B949E]">LOADING_EDITOR...</div>;
  }

  if (!post) {
    return (
      <div className="p-8 text-center font-mono text-sm text-[#F85149]">
        {error || "記事が見つかりません"}
      </div>
    );
  }

  const outOfRangePages = post.pages.filter(
    (p) => post.total_pages > 0 && p.page_number > post.total_pages && p.markdown_content.trim().length > 0
  );
  const currentMarkdown = pageContents[currentPage] ?? "";
  const imageAssets = post.assets.filter((a) => a.kind === "image");

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-mono text-xs">
          <Link
            to="/admin/posts"
            className="inline-flex items-center gap-1 text-[#8B949E] hover:text-[#58A6FF]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            DASHBOARD
          </Link>
          <span className="text-[#30363D]">/</span>
          <span className="text-[#00E5FF]">EDITOR</span>
        </div>

        <div className="flex items-center gap-2">
          {notice && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[#39D353]/50 bg-[#39D353]/10 text-xs font-mono text-[#39D353]">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {notice}
            </span>
          )}
          <Link
            to={`/posts/${post.slug}?page=${currentPage}`}
            target="_blank"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#30363D] bg-[#161B22] text-xs font-mono text-[#E6EDF3] hover:border-[#58A6FF]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            PREVIEW
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded border border-[#F85149]/50 bg-[#F85149]/10 text-xs font-mono text-[#F85149]">
          {error}
        </div>
      )}

      {/* Metadata & PDF Upload Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleSaveMeta}
          className="lg:col-span-8 border border-[#30363D] rounded-md bg-[#161B22] p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-mono text-[#8B949E]">TITLE</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-3 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-mono text-[#8B949E]">SLUG</label>
              <input
                type="text"
                required
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="w-full px-3 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-mono text-[#8B949E]">DESCRIPTION</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div className="sm:col-span-2 space-y-1">
              <label className="block text-[11px] font-mono text-[#8B949E]">TAGS (カンマ区切り)</label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Cloudflare, Network, TypeScript"
                className="w-full px-3 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
              />
            </div>
            <div className="flex items-center gap-2">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PostStatus)}
                className="flex-1 px-2.5 py-1.5 rounded bg-[#0D1117] border border-[#30363D] text-xs font-mono text-[#E6EDF3]"
              >
                <option value="draft">DRAFT</option>
                <option value="published">PUBLISHED</option>
              </select>
              <button
                type="submit"
                disabled={savingMeta}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded bg-[#238636] hover:bg-[#2EA043] text-xs font-mono font-semibold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                SAVE
              </button>
            </div>
          </div>
        </form>

        {/* PDF Upload Box */}
        <div className="lg:col-span-4 border border-[#30363D] rounded-md bg-[#161B22] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-1">
            <div className="text-[11px] font-mono text-[#00E5FF]">PDF_STORAGE // CLOUDFLARE R2</div>
            {post.has_pdf ? (
              <div className="text-xs font-mono text-[#E6EDF3] space-y-0.5">
                <div className="truncate">{post.original_filename}</div>
                <div className="text-[#8B949E]">
                  {post.total_pages} PAGES / {formatBytes(post.file_size_bytes)}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#8B949E]">
                PDFをアップロードすると自動で総ページ数とサムネイルを抽出します。
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded border border-dashed border-[#39D353] bg-[#39D353]/10 hover:bg-[#39D353]/20 text-xs font-mono text-[#39D353] cursor-pointer transition-colors">
              <FilePlus2 className="w-4 h-4" />
              <span>
                {uploadingPdf
                  ? "MERGING & UPLOADING..."
                  : post.has_pdf
                    ? "APPEND_PAGES (+PDF / JPEG / PNG)"
                    : "ADD_PAGES (PDF / JPEG / PNG)"}
              </span>
              <input
                type="file"
                multiple
                accept="application/pdf,.pdf,image/jpeg,.jpg,.jpeg,image/png,.png,image/webp,.webp"
                disabled={uploadingPdf}
                onChange={handleAppendPages}
                className="hidden"
              />
            </label>

            <label className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded border border-[#30363D] bg-[#0D1117] hover:border-[#58A6FF] text-[11px] font-mono text-[#8B949E] hover:text-[#58A6FF] cursor-pointer transition-colors">
              <Upload className="w-3.5 h-3.5" />
              <span>{post.has_pdf ? "REPLACE_ALL_PDF (全体差し替え)" : "UPLOAD_PDF"}</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={uploadingPdf}
                onChange={handleUploadPdf}
                className="hidden"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Out-of-Range Page Notes Warning (After PDF Replacement) */}
      {outOfRangePages.length > 0 && (
        <div className="border border-[#D29922]/60 rounded-md bg-[#D29922]/10 p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-mono text-[#D29922] font-semibold">
            <AlertTriangle className="w-4 h-4" />
            <span>
              退避ページ検出：現在のPDF（全{post.total_pages}ページ）の範囲外に解説が残っています
            </span>
          </div>
          <div className="space-y-2">
            {outOfRangePages.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded bg-[#0D1117] border border-[#30363D] text-xs font-mono"
              >
                <div className="min-w-0 flex-1">
                  <span className="text-[#D29922] font-semibold">PAGE {p.page_number}</span>
                  <span className="text-[#8B949E] ml-2 truncate inline-block max-w-md align-bottom">
                    {p.markdown_content.slice(0, 80)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, post.total_pages)}
                    value={moveTargets[p.page_number] ?? String(post.total_pages)}
                    onChange={(e) =>
                      setMoveTargets((prev) => ({ ...prev, [p.page_number]: e.target.value }))
                    }
                    className="w-14 px-1.5 py-1 rounded bg-[#161B22] border border-[#30363D] text-[#E6EDF3]"
                  />
                  <button
                    type="button"
                    onClick={() => handleReorderPage(p.page_number, "move")}
                    className="px-2 py-1 rounded border border-[#58A6FF] text-[#58A6FF] hover:bg-[#58A6FF]/15 cursor-pointer inline-flex items-center gap-1"
                  >
                    <ArrowRightLeft className="w-3 h-3" />
                    移動
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReorderPage(p.page_number, "merge")}
                    className="px-2 py-1 rounded border border-[#00E5FF] text-[#00E5FF] hover:bg-[#00E5FF]/15 cursor-pointer"
                  >
                    統合
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeletePageNote(p.page_number)}
                    className="p-1 rounded border border-[#F85149]/50 text-[#F85149] hover:bg-[#F85149]/15 cursor-pointer"
                    title="削除"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Split Workspace: PDF Preview + Page Markdown Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-6">
          <PdfPageViewer
            pdfUrl={post.has_pdf ? `/api/posts/${encodeURIComponent(post.slug)}/file?v=${pdfVersion}` : null}
            currentPage={currentPage}
            totalPages={Math.max(1, post.total_pages)}
            documentedPages={post.documented_pages}
            onPageChange={setCurrentPage}
            enableKeyboard={false}
          />
        </div>

        <div className="lg:col-span-6 border border-[#30363D] rounded-md bg-[#161B22] overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-[#30363D] bg-[#0D1117] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 font-mono text-xs">
              <span className="text-[#00E5FF] mr-2">PAGE_{String(currentPage).padStart(2, "0")}.md</span>
              <button
                type="button"
                onClick={() => setEditorTab("write")}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  editorTab === "write"
                    ? "bg-[#161B22] border border-[#30363D] text-[#F0F6FC]"
                    : "text-[#8B949E] hover:text-[#E6EDF3]"
                }`}
              >
                WRITE
              </button>
              <button
                type="button"
                onClick={() => setEditorTab("preview")}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  editorTab === "preview"
                    ? "bg-[#161B22] border border-[#30363D] text-[#F0F6FC]"
                    : "text-[#8B949E] hover:text-[#E6EDF3]"
                }`}
              >
                PREVIEW
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#30363D] bg-[#161B22] text-xs font-mono text-[#8B949E] hover:text-[#E6EDF3] hover:border-[#58A6FF] cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{uploadingImage ? "UPLOADING..." : "IMG"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  disabled={uploadingImage}
                  onChange={handleUploadImage}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                disabled={savingPage}
                onClick={handleSavePage}
                className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#238636] hover:bg-[#2EA043] disabled:opacity-50 text-xs font-mono font-semibold text-white cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingPage ? "SAVING..." : "SAVE_PAGE (⌘S)"}
              </button>
            </div>
          </div>

          {editorTab === "write" ? (
            <textarea
              value={currentMarkdown}
              onChange={(e) =>
                setPageContents((prev) => ({
                  ...prev,
                  [currentPage]: e.target.value,
                }))
              }
              placeholder={`# Page ${currentPage} の解説\n\nこのスライドのポイントやコマンド例を Markdown 形式で記述します...\n\n\`\`\`ts\nconsole.log("Hello Cloudflare Workers");\n\`\`\``}
              className="w-full min-h-[460px] p-4 bg-[#0D1117] text-sm font-mono text-[#E6EDF3] placeholder-[#484F58] focus:outline-none resize-y leading-relaxed"
            />
          ) : (
            <div className="p-5 min-h-[460px] max-h-[65vh] overflow-y-auto bg-[#161B22]">
              <MarkdownView content={currentMarkdown} />
            </div>
          )}
        </div>
      </div>

      {/* Attached Images List */}
      {imageAssets.length > 0 && (
        <div className="border border-[#30363D] rounded-md bg-[#161B22] p-4 space-y-3">
          <div className="text-xs font-mono text-[#8B949E]">ATTACHED_IMAGES ({imageAssets.length})</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {imageAssets.map((a) => (
              <div
                key={a.id}
                className="border border-[#30363D] rounded bg-[#0D1117] overflow-hidden flex flex-col"
              >
                <img
                  src={`/api/assets/${a.id}`}
                  alt=""
                  className="w-full h-24 object-cover border-b border-[#30363D]"
                />
                <div className="p-1.5 flex items-center justify-between text-[10px] font-mono text-[#8B949E]">
                  <span>{formatBytes(a.size_bytes)}</span>
                  <button
                    type="button"
                    onClick={() => handleDeleteAsset(a.id)}
                    className="text-[#8B949E] hover:text-[#F85149] cursor-pointer"
                    title="削除"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
