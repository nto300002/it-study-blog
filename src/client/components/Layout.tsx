import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Terminal,
  Search,
  Settings,
  LayoutDashboard,
  LogOut,
  FileText,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import { apiFetch } from "../lib/api";
import type { PostSummary } from "../../shared/types";

export function Layout({ children }: { children: React.ReactNode }) {
  const { settings, auth, logout } = useApp();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PostSummary[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      } else if (e.key === "Escape") {
        setCmdOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!cmdOpen) return;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch<{ posts: PostSummary[] }>(
          `/api/posts?q=${encodeURIComponent(query)}&limit=10`
        );
        setResults(res.posts);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [cmdOpen, query]);

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  return (
    <div className="min-h-screen flex flex-col">
      <header className="sticky top-0 z-40 border-b border-[#39D353]/20 bg-[#061410]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 group min-w-0">
            <div className="w-8 h-8 rounded border border-[#30363D] bg-[#161B22] flex items-center justify-center group-hover:border-[#00E5FF] transition-colors shrink-0">
              <Terminal className="w-4 h-4 text-[#00E5FF]" />
            </div>
            <div className="truncate">
              <span className="font-mono text-sm font-semibold tracking-tight text-[#F0F6FC] group-hover:text-[#00E5FF] transition-colors">
                {settings.site_title}
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-xs font-mono text-[#8B949E] bg-[#161B22] border border-[#30363D] rounded hover:border-[#58A6FF] hover:text-[#E6EDF3] transition-colors cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">SEARCH_DOCS</span>
              <kbd className="hidden sm:inline px-1.5 py-0.5 text-[10px] bg-[#0D1117] border border-[#30363D] rounded text-[#8B949E]">
                ⌘K
              </kbd>
            </button>

            {auth.authenticated && (
              <>
                <Link
                  to="/admin/posts"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono bg-[#161B22] border border-[#30363D] rounded text-[#58A6FF] hover:border-[#58A6FF] transition-colors"
                >
                  <LayoutDashboard className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">ADMIN</span>
                </Link>
                <Link
                  to="/admin/settings"
                  className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono bg-[#161B22] border border-[#30363D] rounded text-[#E6EDF3] hover:border-[#00E5FF] hover:text-[#00E5FF] transition-colors"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">SETTINGS</span>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="ログアウト"
                  className="flex items-center gap-1 px-2 py-1.5 text-xs font-mono bg-[#161B22] border border-[#30363D] rounded text-[#8B949E] hover:border-[#F85149] hover:text-[#F85149] transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 py-6">{children}</main>

      <footer className="border-t border-[#39D353]/20 bg-[#061410]/70 py-5 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs font-mono text-[#8B949E]">
          <div className="flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-[#39D353]" />
            <span>EDGE: CLOUDFLARE WORKERS + D1 + R2</span>
          </div>
          <div className="flex items-center gap-4">
            <span>AUTHOR: {settings.author_name}</span>
            {settings.github_url && (
              <a
                href={settings.github_url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#58A6FF]"
              >
                GITHUB
              </a>
            )}
            {settings.x_url && (
              <a
                href={settings.x_url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#58A6FF]"
              >
                X
              </a>
            )}
          </div>
        </div>
      </footer>

      {/* Command Palette Search Modal */}
      {cmdOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-start justify-center pt-20 px-4"
          onClick={() => setCmdOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-[#161B22] border border-[#30363D] rounded-md shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[#30363D]">
              <Search className="w-4 h-4 text-[#00E5FF] shrink-0" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="タイトル・概要・各ページのMarkdown解説を検索..."
                className="flex-1 bg-transparent text-sm text-[#E6EDF3] placeholder-[#8B949E] focus:outline-none font-mono"
              />
              <button
                type="button"
                onClick={() => setCmdOpen(false)}
                className="text-[#8B949E] hover:text-[#E6EDF3] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto divide-y divide-[#21262D]">
              {searching ? (
                <div className="p-4 text-xs font-mono text-[#8B949E]">SEARCHING...</div>
              ) : results.length === 0 ? (
                <div className="p-4 text-xs font-mono text-[#8B949E]">
                  一致するドキュメントが見つかりません
                </div>
              ) : (
                results.map((post) => (
                  <button
                    key={post.id}
                    type="button"
                    onClick={() => {
                      setCmdOpen(false);
                      navigate(`/posts/${post.slug}`);
                    }}
                    className="w-full text-left px-4 py-3 hover:bg-[#1F2937]/60 transition-colors flex items-start gap-3 cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-[#58A6FF] mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-[#F0F6FC] truncate">{post.title}</div>
                      {post.description && (
                        <div className="text-xs text-[#8B949E] truncate mt-0.5">{post.description}</div>
                      )}
                      <div className="flex items-center gap-2 mt-1 text-[11px] font-mono text-[#8B949E]">
                        <span>{post.total_pages} PAGES</span>
                        {post.tags.slice(0, 3).map((t) => (
                          <span key={t} className="text-[#58A6FF]">
                            #{t}
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
