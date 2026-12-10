import React, { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Columns2,
  Rows2,
  EyeOff,
  Eye,
  Edit3,
  FileCode2,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { useApp } from "../context/AppContext";
import { PdfPageViewer } from "../components/PdfPageViewer";
import { MarkdownView } from "../components/MarkdownView";
import { ExportForAiMenu } from "../components/ExportForAiMenu";
import type { LayoutMode, PostDetail } from "../../shared/types";

export function PostViewPage() {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { settings, auth } = useApp();

  const [post, setPost] = useState<PostDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [markdown, setMarkdown] = useState("");
  const [loadingMd, setLoadingMd] = useState(false);
  const [layout, setLayout] = useState<LayoutMode>(settings.default_layout);
  const [hideEmptyMd, setHideEmptyMd] = useState(false);

  useEffect(() => {
    setLayout(settings.default_layout);
  }, [settings.default_layout]);

  // Fetch post detail
  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    setError(null);

    apiFetch<PostDetail>(`/api/posts/${encodeURIComponent(slug)}`)
      .then((data) => {
        setPost(data);
        document.title = `${data.title} | ${settings.site_title}`;

        const urlPage = Number.parseInt(searchParams.get("page") || "", 10);
        const savedPage = Number.parseInt(localStorage.getItem(`study_page:${slug}`) || "", 10);
        const maxPage = Math.max(1, data.total_pages || 1);

        const initial =
          Number.isInteger(urlPage) && urlPage >= 1
            ? Math.min(urlPage, maxPage)
            : Number.isInteger(savedPage) && savedPage >= 1
              ? Math.min(savedPage, maxPage)
              : 1;

        setCurrentPage(initial);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "記事が見つかりませんでした");
      })
      .finally(() => setLoading(false));
  }, [slug]);

  // Sync URL query and localStorage when currentPage changes
  const handlePageChange = (nextPage: number) => {
    setCurrentPage(nextPage);
    if (slug) {
      localStorage.setItem(`study_page:${slug}`, String(nextPage));
    }
    setSearchParams({ page: String(nextPage) }, { replace: true });
  };

  // Fetch page markdown
  useEffect(() => {
    if (!slug || !post) return;
    setLoadingMd(true);
    apiFetch<{ markdown_content: string }>(
      `/api/posts/${encodeURIComponent(slug)}/pages/${currentPage}`
    )
      .then((data) => setMarkdown(data.markdown_content || ""))
      .catch(() => setMarkdown(""))
      .finally(() => setLoadingMd(false));
  }, [slug, post, currentPage]);

  if (loading) {
    return <div className="p-8 text-center font-mono text-xs text-[#8B949E]">LOADING_DOCUMENT...</div>;
  }

  if (error || !post) {
    return (
      <div className="border border-[#30363D] rounded-md bg-[#161B22] p-8 text-center space-y-4">
        <p className="font-mono text-sm text-[#F85149]">{error || "ドキュメントが見つかりません"}</p>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-[#30363D] rounded text-[#58A6FF] hover:border-[#58A6FF]"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          BACK_TO_INDEX
        </Link>
      </div>
    );
  }

  const hasMd = markdown.trim().length > 0;
  const showMdPanel = !(hideEmptyMd && !hasMd);

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border border-[#30363D] rounded-md bg-[#161B22] px-4 py-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <Link to="/" className="text-[#8B949E] hover:text-[#58A6FF] inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" />
              INDEX
            </Link>
            <span className="text-[#30363D]">/</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] border ${
                post.status === "published"
                  ? "border-[#39D353]/40 bg-[#39D353]/10 text-[#39D353]"
                  : "border-[#D29922]/40 bg-[#D29922]/10 text-[#D29922]"
              }`}
            >
              STATUS: {post.status.toUpperCase()}
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] border border-[#30363D] bg-[#0D1117] text-[#00E5FF]">
              PAGE {String(currentPage).padStart(2, "0")} / {String(Math.max(1, post.total_pages)).padStart(2, "0")}
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-[#F0F6FC] truncate">{post.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLayout(layout === "split" ? "stacked" : "split")}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono bg-[#0D1117] border border-[#30363D] rounded text-[#E6EDF3] hover:border-[#58A6FF] cursor-pointer"
            title="レイアウト切替"
          >
            {layout === "split" ? <Rows2 className="w-3.5 h-3.5" /> : <Columns2 className="w-3.5 h-3.5" />}
            {layout === "split" ? "STACKED" : "SPLIT"}
          </button>

          <button
            type="button"
            onClick={() => setHideEmptyMd((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border rounded cursor-pointer ${
              hideEmptyMd
                ? "bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]"
                : "bg-[#0D1117] border-[#30363D] text-[#8B949E] hover:text-[#E6EDF3]"
            }`}
            title="未記入ページでは解説エリアを折りたたむ"
          >
            {hideEmptyMd ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            AUTO_HIDE_EMPTY
          </button>

          <ExportForAiMenu slug={post.slug} hasPdf={post.has_pdf} />

          {auth.authenticated && (
            <Link
              to={`/admin/posts/${post.id}/edit`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono bg-[#58A6FF]/15 border border-[#58A6FF] rounded text-[#58A6FF] hover:bg-[#58A6FF]/25"
            >
              <Edit3 className="w-3.5 h-3.5" />
              EDIT
            </Link>
          )}
        </div>
      </div>

      {/* Main Split / Stacked Workspace */}
      <div
        className={`grid gap-4 items-start ${
          layout === "split" && showMdPanel ? "grid-cols-1 lg:grid-cols-12" : "grid-cols-1"
        }`}
      >
        <div className={layout === "split" && showMdPanel ? "lg:col-span-7" : ""}>
          <PdfPageViewer
            pdfUrl={post.has_pdf ? `/api/posts/${encodeURIComponent(post.slug)}/file` : null}
            currentPage={currentPage}
            totalPages={post.total_pages}
            documentedPages={post.documented_pages}
            onPageChange={handlePageChange}
          />
        </div>

        {showMdPanel && (
          <div
            className={`border border-[#30363D] rounded-md bg-[#161B22] overflow-hidden ${
              layout === "split" ? "lg:col-span-5" : ""
            }`}
          >
            <div className="px-4 py-2.5 border-b border-[#30363D] bg-[#0D1117] flex items-center justify-between">
              <div className="flex items-center gap-2 font-mono text-xs text-[#F0F6FC]">
                <FileCode2 className="w-4 h-4 text-[#00E5FF]" />
                <span>NOTES // PAGE_{String(currentPage).padStart(2, "0")}.md</span>
              </div>
              <span
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                  hasMd
                    ? "border-[#39D353]/40 text-[#39D353] bg-[#39D353]/10"
                    : "border-[#30363D] text-[#8B949E]"
                }`}
              >
                {hasMd ? "MD: READY" : "MD: EMPTY"}
              </span>
            </div>

            <div className="p-5 max-h-[75vh] overflow-y-auto">
              {loadingMd ? (
                <div className="text-xs font-mono text-[#8B949E]">LOADING_NOTES...</div>
              ) : (
                <MarkdownView content={markdown} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
