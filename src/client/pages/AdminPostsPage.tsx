import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus, Edit3, Trash2, ExternalLink, FileText, Settings } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { PostSummary } from "../../shared/types";

export function AdminPostsPage() {
  const navigate = useNavigate();
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadPosts = async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ posts: PostSummary[] }>("/api/admin/posts");
      setPosts(data.posts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "一覧の取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPosts();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ id: string }>("/api/admin/posts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: newTitle.trim(), slug: newSlug.trim() || undefined }),
      });
      navigate(`/admin/posts/${res.id}/edit`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "作成に失敗しました");
      setCreating(false);
    }
  };

  const handleToggleStatus = async (post: PostSummary) => {
    const nextStatus = post.status === "published" ? "draft" : "published";
    try {
      await apiFetch(`/api/admin/posts/${post.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ステータス更新に失敗しました");
    }
  };

  const handleDelete = async (post: PostSummary) => {
    if (
      !window.confirm(
        `記事「${post.title}」を削除しますか？\n関連する PDF・サムネイル・添付画像も R2 から完全削除されます。`
      )
    ) {
      return;
    }
    try {
      await apiFetch(`/api/admin/posts/${post.id}`, { method: "DELETE" });
      await loadPosts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "削除に失敗しました");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-xs font-mono text-[#00E5FF]">ADMIN // POSTS_DASHBOARD</div>
          <h1 className="text-2xl font-bold text-[#F0F6FC] mt-0.5">記事管理ダッシュボード</h1>
        </div>
        <Link
          to="/admin/settings"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono bg-[#161B22] border border-[#30363D] rounded text-[#E6EDF3] hover:border-[#00E5FF] hover:text-[#00E5FF]"
        >
          <Settings className="w-4 h-4" />
          SITE_SETTINGS
        </Link>
      </div>

      {error && (
        <div className="p-3 rounded border border-[#F85149]/50 bg-[#F85149]/10 text-xs font-mono text-[#F85149]">
          {error}
        </div>
      )}

      {/* Quick Create Form */}
      <form
        onSubmit={handleCreate}
        className="border border-[#30363D] rounded-md bg-[#161B22] p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-end"
      >
        <div className="flex-1 space-y-1">
          <label className="block text-[11px] font-mono text-[#8B949E]">NEW_DOCUMENT_TITLE *</label>
          <input
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="例：Cloudflare Workers アーキテクチャ入門"
            className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
          />
        </div>
        <div className="w-full md:w-60 space-y-1">
          <label className="block text-[11px] font-mono text-[#8B949E]">SLUG (任意・英数字)</label>
          <input
            type="text"
            value={newSlug}
            onChange={(e) => setNewSlug(e.target.value)}
            placeholder="cloudflare-workers-intro"
            className="w-full px-3 py-2 rounded bg-[#0D1117] border border-[#30363D] text-sm font-mono text-[#E6EDF3] focus:outline-none focus:border-[#00E5FF]"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded bg-[#238636] hover:bg-[#2EA043] disabled:opacity-50 text-xs font-mono font-semibold text-white cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          CREATE_DRAFT
        </button>
      </form>

      {/* Posts Table */}
      <div className="border border-[#30363D] rounded-md bg-[#161B22] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#30363D] bg-[#0D1117] text-[11px] font-mono text-[#8B949E]">
                <th className="py-3 px-4">DOCUMENT</th>
                <th className="py-3 px-4">STATUS</th>
                <th className="py-3 px-4">PAGES / MD</th>
                <th className="py-3 px-4">UPDATED</th>
                <th className="py-3 px-4 text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#21262D] text-sm">
              {loading ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center font-mono text-xs text-[#8B949E]">
                    LOADING...
                  </td>
                </tr>
              ) : posts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center font-mono text-xs text-[#8B949E]">
                    記事がまだありません。上のフォームから作成してください。
                  </td>
                </tr>
              ) : (
                posts.map((post) => (
                  <tr key={post.id} className="hover:bg-[#1F2937]/30">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-3">
                        <FileText className="w-4 h-4 text-[#58A6FF] shrink-0" />
                        <div className="min-w-0">
                          <Link
                            to={`/admin/posts/${post.id}/edit`}
                            className="font-medium text-[#F0F6FC] hover:text-[#58A6FF] block truncate max-w-md"
                          >
                            {post.title}
                          </Link>
                          <span className="text-xs font-mono text-[#8B949E]">/posts/{post.slug}</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(post)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer ${
                          post.status === "published"
                            ? "border-[#39D353]/50 bg-[#39D353]/10 text-[#39D353]"
                            : "border-[#D29922]/50 bg-[#D29922]/10 text-[#D29922]"
                        }`}
                      >
                        {post.status.toUpperCase()}
                      </button>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#8B949E]">
                      {post.total_pages}P / MD:{post.documented_pages_count ?? 0}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-[#8B949E]">
                      {post.updated_at.slice(0, 16)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/posts/${post.slug}`}
                          target="_blank"
                          className="p-1.5 rounded border border-[#30363D] bg-[#0D1117] text-[#8B949E] hover:text-[#E6EDF3]"
                          title="プレビュー"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                        <Link
                          to={`/admin/posts/${post.id}/edit`}
                          className="p-1.5 rounded border border-[#30363D] bg-[#0D1117] text-[#58A6FF] hover:border-[#58A6FF]"
                          title="編集"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDelete(post)}
                          className="p-1.5 rounded border border-[#30363D] bg-[#0D1117] text-[#8B949E] hover:border-[#F85149] hover:text-[#F85149] cursor-pointer"
                          title="削除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
