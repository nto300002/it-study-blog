import React, { useMemo, useRef } from "react";
import { renderSafeMarkdown } from "../lib/markdown";

interface MarkdownViewProps {
  content: string;
  emptyMessage?: string;
}

export function MarkdownView({
  content,
  emptyMessage = "このページの解説メモはまだ記入されていません。",
}: MarkdownViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const html = useMemo(() => renderSafeMarkdown(content), [content]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const btn = target.closest<HTMLButtonElement>("button[data-copy-code]");
    if (!btn) return;
    const raw = btn.getAttribute("data-copy-code");
    if (!raw) return;
    navigator.clipboard.writeText(decodeURIComponent(raw)).then(() => {
      const prev = btn.textContent;
      btn.textContent = "COPIED";
      setTimeout(() => {
        btn.textContent = prev || "COPY";
      }, 1500);
    });
  };

  if (!content.trim()) {
    return (
      <div className="p-6 border border-dashed border-[#30363D] rounded bg-[#0D1117]/60 text-center">
        <p className="text-xs font-mono text-[#8B949E]">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      className="md-body"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
