import React, { useEffect, useRef, useState } from "react";
import {
  Download,
  ChevronDown,
  Copy,
  Check,
  Package,
  FileCode2,
  FileText,
  Loader2,
} from "lucide-react";
import {
  copyPostMarkdown,
  downloadAiBundleZip,
  downloadPostMarkdown,
  downloadPostPdf,
} from "../lib/export";

interface ExportForAiMenuProps {
  slug: string;
  hasPdf: boolean;
}

export function ExportForAiMenu({ slug, hasPdf }: ExportForAiMenuProps) {
  const [open, setOpen] = useState(false);
  const [busyAction, setBusyAction] = useState<"copy" | "zip" | "md" | "pdf" | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const runAction = async (
    action: "copy" | "zip" | "md" | "pdf",
    fn: () => Promise<void>
  ) => {
    setBusyAction(action);
    setError(null);
    try {
      await fn();
      if (action === "copy") {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "エクスポートに失敗しました");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen((v) => !v);
        }}
        disabled={busyAction !== null}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono bg-[#39D353]/10 border border-[#39D353]/50 rounded text-[#39D353] hover:bg-[#39D353]/20 hover:border-[#39D353] transition-colors cursor-pointer disabled:opacity-60"
        title="AIエージェント向けにMarkdown・スライドをエクスポート"
      >
        {busyAction ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : copied ? (
          <Check className="w-3.5 h-3.5" />
        ) : (
          <Download className="w-3.5 h-3.5" />
        )}
        <span>{busyAction === "zip" ? "BUILDING_ZIP..." : copied ? "COPIED!" : "EXPORT_FOR_AI"}</span>
        <ChevronDown className="w-3 h-3 opacity-80" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-72 z-50 rounded-md border border-[#30363D] bg-[#161B22] shadow-2xl overflow-hidden">
          <div className="px-3 py-2 border-b border-[#21262D] bg-[#0D1117] text-[10px] font-mono text-[#8B949E]">
            AI AGENT EXPORT // MARKDOWN + SLIDES
          </div>

          <div className="p-1.5 space-y-1">
            <button
              type="button"
              onClick={() => runAction("copy", () => copyPostMarkdown(slug))}
              className="w-full text-left px-2.5 py-2 rounded hover:bg-[#1F2937]/70 transition-colors flex items-start gap-2.5 cursor-pointer"
            >
              <Copy className="w-4 h-4 text-[#00E5FF] mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-mono font-semibold text-[#F0F6FC]">
                  Copy Markdown (for Chat AI)
                </div>
                <div className="text-[11px] text-[#8B949E]">
                  全ページ解説をクリップボードへ即コピー
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runAction("zip", () => downloadAiBundleZip(slug))}
              className="w-full text-left px-2.5 py-2 rounded bg-[#39D353]/10 border border-[#39D353]/30 hover:bg-[#39D353]/20 transition-colors flex items-start gap-2.5 cursor-pointer"
            >
              <Package className="w-4 h-4 text-[#39D353] mt-0.5 shrink-0" />
              <div>
                <div className="flex items-center gap-1.5 text-xs font-mono font-semibold text-[#39D353]">
                  <span>Download AI Bundle (.zip)</span>
                  <span className="text-[9px] px-1 py-0.5 rounded bg-[#39D353]/20 border border-[#39D353]/40">
                    推奨
                  </span>
                </div>
                <div className="text-[11px] text-[#C9D1D9]">
                  README.md + pages/ + slides.pdf + 画像一式
                </div>
              </div>
            </button>

            <div className="border-t border-[#21262D] my-1" />

            <button
              type="button"
              onClick={() => runAction("md", () => downloadPostMarkdown(slug))}
              className="w-full text-left px-2.5 py-2 rounded hover:bg-[#1F2937]/70 transition-colors flex items-start gap-2.5 cursor-pointer"
            >
              <FileCode2 className="w-4 h-4 text-[#58A6FF] mt-0.5 shrink-0" />
              <div>
                <div className="text-xs font-mono text-[#E6EDF3]">Download Markdown (.md)</div>
                <div className="text-[11px] text-[#8B949E]">Frontmatter 付き統合 Markdown を保存</div>
              </div>
            </button>

            {hasPdf && (
              <button
                type="button"
                onClick={() => runAction("pdf", () => downloadPostPdf(slug))}
                className="w-full text-left px-2.5 py-2 rounded hover:bg-[#1F2937]/70 transition-colors flex items-start gap-2.5 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#D29922] mt-0.5 shrink-0" />
                <div>
                  <div className="text-xs font-mono text-[#E6EDF3]">Download Slides (.pdf)</div>
                  <div className="text-[11px] text-[#8B949E]">スライド PDF 本体のみ保存</div>
                </div>
              </button>
            )}
          </div>

          {error && (
            <div className="px-3 py-2 border-t border-[#F85149]/40 bg-[#F85149]/10 text-[11px] font-mono text-[#F85149]">
              {error}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
