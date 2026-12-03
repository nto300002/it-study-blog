import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search, FileText, Layers, Calendar, Tag, BookOpen } from "lucide-react";
import { apiFetch } from "../lib/api";
import { useApp } from "../context/AppContext";
import type { PostSummary } from "../../shared/types";

export function HomePage() {
  const { settings } = useApp();
  const [posts, setPosts] = useState<PostSummary[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    document.title = settings.site_title;
  }, [settings.site_title]);

  useEffect(() => {
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set("q", query.trim());
        if (selectedTag) params.set("tag", selectedTag);
        const res = await apiFetch<{ posts: PostSummary[]; allTags: string[] }>(
          `/api/posts?${params.toString()}`
        );
        setPosts(res.posts);
        setAllTags(res.allTags);
      } catch {
        setPosts([]);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, selectedTag]);

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <section className="border border-[#30363D] rounded-md bg-[#161B22]/90 p-6 relative overflow-hidden">
        <div className="absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#00E5FF] to-transparent opacity-70" />
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-2 py-0.5 rounded border border-[#30363D] bg-[#0D1117] text-[11px] font-mono text-[#00E5FF]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#39D353]" />
              SYSTEM.ONLINE // KNOWLEDGE_BASE
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#F0F6FC]">
              {settings.site_title}
            </h1>
            <p className="text-sm text-[#8B949E] max-w-2xl">{settings.site_subtitle}</p>
          </div>

          <div className="w-full md:w-80">
            <div className="flex items-center gap-2 px-3 py-2 bg-[#0D1117] border border-[#30363D] rounded focus-within:border-[#00E5FF] transition-colors">
              <Search className="w-4 h-4 text-[#8B949E]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="キーワード・解説本文を検索..."
                className="flex-1 bg-transparent text-sm text-[#E6EDF3] placeholder-[#8B949E] focus:outline-none font-mono"
              />
            </div>
          </div>
        </div>

        {/* Tag Filter Bar */}
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mt-5 pt-4 border-t border-[#21262D]">
            <Tag className="w-3.5 h-3.5 text-[#8B949E] mr-1" />
            <button
              type="button"
              onClick={() => setSelectedTag("")}
              className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors cursor-pointer ${
                selectedTag === ""
                  ? "bg-[#58A6FF]/15 border-[#58A6FF] text-[#58A6FF]"
                  : "bg-[#0D1117] border-[#30363D] text-[#8B949E] hover:text-[#E6EDF3]"
              }`}
            >
              ALL
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(tag === selectedTag ? "" : tag)}
                className={`px-2.5 py-1 rounded text-xs font-mono border transition-colors cursor-pointer ${
                  selectedTag === tag
                    ? "bg-[#00E5FF]/15 border-[#00E5FF] text-[#00E5FF]"
                    : "bg-[#0D1117] border-[#30363D] text-[#8B949E] hover:text-[#E6EDF3]"
                }`}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Posts Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-72 rounded-md border border-[#30363D] bg-[#161B22]/60 animate-pulse"
            />
          ))}
        </div>
      ) : posts.length === 0 ? (
        <div className="border border-dashed border-[#30363D] rounded-md bg-[#161B22]/50 p-12 text-center space-y-2">
          <BookOpen className="w-8 h-8 text-[#484F58] mx-auto" />
          <p className="font-mono text-sm text-[#8B949E]">
            {query || selectedTag
              ? "条件に一致する学習ドキュメントが見つかりませんでした。"
              : "公開済みの学習ドキュメントはまだありません。"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {posts.map((post) => (
            <Link
              key={post.id}
              to={`/posts/${post.slug}`}
              className="group flex flex-col border border-[#30363D] rounded-md bg-[#161B22] hover:border-[#58A6FF] transition-all overflow-hidden"
            >
              <div className="aspect-[16/9] bg-[#0B0F14] border-b border-[#30363D] relative overflow-hidden flex items-center justify-center">
                {post.thumbnail_asset_id ? (
                  <img
                    src={`/api/assets/${post.thumbnail_asset_id}`}
                    alt={post.title}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    loading="lazy"
                  />
                ) : (
                  <FileText className="w-10 h-10 text-[#30363D]" />
                )}
                <div className="absolute top-2 right-2 px-2 py-0.5 rounded bg-[#0D1117]/90 border border-[#30363D] text-[10px] font-mono text-[#00E5FF]">
                  {post.total_pages} PAGES
                </div>
              </div>

              <div className="p-4 flex-1 flex flex-col">
                <h2 className="text-base font-semibold text-[#F0F6FC] group-hover:text-[#58A6FF] transition-colors line-clamp-2">
                  {post.title}
                </h2>
                {post.description && (
                  <p className="text-xs text-[#8B949E] mt-1.5 line-clamp-2 flex-1">
                    {post.description}
                  </p>
                )}

                {post.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-3">
                    {post.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-1.5 py-0.5 rounded bg-[#0D1117] border border-[#30363D] text-[10px] font-mono text-[#58A6FF]"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                <div className="mt-4 pt-3 border-t border-[#21262D] flex items-center justify-between text-[11px] font-mono text-[#8B949E]">
                  <span className="flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-[#39D353]" />
                    MD: {post.documented_pages_count ?? 0}/{post.total_pages}
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {(post.published_at || post.created_at).slice(0, 10)}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
