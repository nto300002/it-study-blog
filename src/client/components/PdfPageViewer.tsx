import React, { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize2, Minimize2, FileWarning } from "lucide-react";
import { pdfjsLib } from "../lib/pdf";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist/types/src/display/api";

interface PdfPageViewerProps {
  pdfUrl: string | null;
  currentPage: number;
  totalPages: number;
  documentedPages?: number[];
  onPageChange: (page: number) => void;
  onLoadedPages?: (numPages: number) => void;
  enableKeyboard?: boolean;
}

export function PdfPageViewer({
  pdfUrl,
  currentPage,
  totalPages,
  documentedPages = [],
  onPageChange,
  onLoadedPages,
  enableKeyboard = true,
}: PdfPageViewerProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfRef = useRef<PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [loadingDoc, setLoadingDoc] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [docPages, setDocPages] = useState(totalPages);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pageInput, setPageInput] = useState(String(currentPage));

  const effectiveTotal = Math.max(docPages, totalPages, 1);
  const documentedSet = new Set(documentedPages);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // Load PDF document
  useEffect(() => {
    let cancelled = false;
    if (!pdfUrl) {
      pdfRef.current = null;
      return;
    }

    setLoadingDoc(true);
    setError(null);

    const loadingTask = pdfjsLib.getDocument({
      url: pdfUrl,
      withCredentials: true,
    });

    loadingTask.promise
      .then((pdf) => {
        if (cancelled) {
          void pdf.destroy();
          return;
        }
        pdfRef.current = pdf;
        setDocPages(pdf.numPages);
        onLoadedPages?.(pdf.numPages);
        setLoadingDoc(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "PDFの読み込みに失敗しました");
        setLoadingDoc(false);
      });

    return () => {
      cancelled = true;
      if (pdfRef.current) {
        void pdfRef.current.destroy();
        pdfRef.current = null;
      }
    };
  }, [pdfUrl]);

  // Render active page
  useEffect(() => {
    const pdf = pdfRef.current;
    const canvas = canvasRef.current;
    if (!pdf || !canvas || loadingDoc) return;

    const clampedPage = Math.min(Math.max(1, currentPage), pdf.numPages);
    let cancelled = false;

    const renderPage = async () => {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
      }
      setRendering(true);
      try {
        const page = await pdf.getPage(clampedPage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const containerWidth = Math.max(320, (wrapperRef.current?.clientWidth || 720) - 32);
        const fitScale = containerWidth / baseViewport.width;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: fitScale * zoom * dpr });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err: unknown) {
        if (err && typeof err === "object" && "name" in err && err.name === "RenderingCancelledException") {
          return;
        }
        if (!cancelled) {
          setError("ページの描画に失敗しました");
        }
      } finally {
        if (!cancelled) setRendering(false);
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
    };
  }, [currentPage, zoom, loadingDoc, isFullscreen]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!enableKeyboard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        if (currentPage > 1) onPageChange(currentPage - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        if (currentPage < effectiveTotal) onPageChange(currentPage + 1);
      } else if (e.key.toLowerCase() === "f" && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enableKeyboard, currentPage, effectiveTotal, onPageChange]);

  const toggleFullscreen = () => {
    if (!wrapperRef.current) return;
    if (!document.fullscreenElement) {
      wrapperRef.current.requestFullscreen?.().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen?.().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const submitPageInput = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseInt(pageInput, 10);
    if (Number.isInteger(num) && num >= 1 && num <= effectiveTotal) {
      onPageChange(num);
    } else {
      setPageInput(String(currentPage));
    }
  };

  return (
    <div
      ref={wrapperRef}
      className="flex flex-col border border-[#30363D] rounded-md bg-[#161B22] overflow-hidden"
    >
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#30363D] bg-[#0D1117]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            className="p-1.5 rounded border border-[#30363D] bg-[#161B22] text-[#E6EDF3] hover:border-[#58A6FF] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            title="前のページ (←)"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form onSubmit={submitPageInput} className="flex items-center gap-1 font-mono text-xs">
            <span className="text-[#8B949E] pl-1">PAGE</span>
            <input
              type="text"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className="w-11 px-1.5 py-1 text-center bg-[#161B22] border border-[#30363D] rounded text-[#00E5FF] focus:outline-none focus:border-[#00E5FF]"
            />
            <span className="text-[#8B949E] pr-1">/ {effectiveTotal}</span>
          </form>

          <button
            type="button"
            disabled={currentPage >= effectiveTotal}
            onClick={() => onPageChange(currentPage + 1)}
            className="p-1.5 rounded border border-[#30363D] bg-[#161B22] text-[#E6EDF3] hover:border-[#58A6FF] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            title="次のページ (→)"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 font-mono text-xs">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
            className="p-1.5 rounded border border-[#30363D] bg-[#161B22] text-[#8B949E] hover:text-[#E6EDF3] hover:border-[#58A6FF] cursor-pointer"
            title="縮小"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center text-[#8B949E]">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, +(z + 0.25).toFixed(2)))}
            className="p-1.5 rounded border border-[#30363D] bg-[#161B22] text-[#8B949E] hover:text-[#E6EDF3] hover:border-[#58A6FF] cursor-pointer"
            title="拡大"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="p-1.5 rounded border border-[#30363D] bg-[#161B22] text-[#8B949E] hover:text-[#00E5FF] hover:border-[#00E5FF] cursor-pointer"
            title="フルスクリーン (F)"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Canvas Area */}
      <div className="relative flex-1 min-h-[360px] max-h-[75vh] overflow-auto flex items-center justify-center p-4 bg-[#0B0F14]">
        {!pdfUrl ? (
          <div className="text-center text-[#8B949E] font-mono text-xs space-y-2">
            <FileWarning className="w-8 h-8 mx-auto text-[#484F58]" />
            <p>PDFファイルがアップロードされていません</p>
          </div>
        ) : error ? (
          <div className="text-center text-[#F85149] font-mono text-xs">{error}</div>
        ) : (
          <>
            {(loadingDoc || rendering) && (
              <div className="absolute top-3 right-3 px-2 py-1 rounded bg-[#0D1117]/90 border border-[#30363D] text-[10px] font-mono text-[#00E5FF]">
                RENDERING...
              </div>
            )}
            <canvas ref={canvasRef} className="shadow-xl rounded-xs border border-[#30363D]" />
          </>
        )}
      </div>

      {/* Page Indicator Strip */}
      {effectiveTotal > 1 && (
        <div className="px-3 py-2 border-t border-[#30363D] bg-[#0D1117] flex items-center gap-1 overflow-x-auto">
          {Array.from({ length: effectiveTotal }, (_, i) => i + 1).map((p) => {
            const active = p === currentPage;
            const hasDoc = documentedSet.has(p);
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPageChange(p)}
                title={hasDoc ? `Page ${p} (解説あり)` : `Page ${p}`}
                className={`relative shrink-0 min-w-[28px] h-7 px-1.5 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                  active
                    ? "bg-[#58A6FF]/20 border-[#58A6FF] text-[#F0F6FC] font-semibold"
                    : "bg-[#161B22] border-[#30363D] text-[#8B949E] hover:border-[#58A6FF]/60 hover:text-[#E6EDF3]"
                }`}
              >
                {p}
                {hasDoc && (
                  <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[#00E5FF]" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
