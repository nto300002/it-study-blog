import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument } from "pdf-lib";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export { pdfjsLib };

export async function extractPdfMetadataAndThumbnail(
  file: File
): Promise<{ totalPages: number; thumbnailBlob: Blob | null }> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;

  let thumbnailBlob: Blob | null = null;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const targetWidth = 640;
    const scale = targetWidth / viewport.width;
    const scaledViewport = page.getViewport({ scale });

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(scaledViewport.width);
    canvas.height = Math.round(scaledViewport.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: scaledViewport }).promise;
      thumbnailBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((blob) => resolve(blob), "image/webp", 0.85)
      );
    }
  } catch {
    thumbnailBlob = null;
  } finally {
    await pdf.destroy();
  }

  return { totalPages, thumbnailBlob };
}

async function convertImageFileToPngBytes(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG変換に失敗しました"))), "image/png")
    );
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export async function appendFilesToPdf(
  existingPdfUrl: string | null,
  files: File[],
  outputFilename = "document.pdf"
): Promise<{ mergedFile: File; addedPages: number; totalPages: number; thumbnailBlob: Blob | null }> {
  let mergedPdf: PDFDocument;

  if (existingPdfUrl) {
    const res = await fetch(existingPdfUrl, { credentials: "same-origin" });
    if (!res.ok) {
      throw new Error(`既存PDFの取得に失敗しました (HTTP ${res.status})`);
    }
    const existingBytes = await res.arrayBuffer();
    mergedPdf = await PDFDocument.load(existingBytes);
  } else {
    mergedPdf = await PDFDocument.create();
  }

  const beforePages = mergedPdf.getPageCount();

  for (const file of files) {
    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");

    if (isPdf) {
      const srcBytes = await file.arrayBuffer();
      const srcPdf = await PDFDocument.load(srcBytes);
      const copied = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
      for (const page of copied) {
        mergedPdf.addPage(page);
      }
      continue;
    }

    const isJpeg =
      file.type === "image/jpeg" || lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg");
    const isPng = file.type === "image/png" || lowerName.endsWith(".png");
    const isOtherImage = file.type.startsWith("image/") || /\.(webp|gif|bmp)$/i.test(lowerName);

    if (!isJpeg && !isPng && !isOtherImage) {
      throw new Error(`非対応のファイル形式です: ${file.name}（PDF / JPEG / PNG / WebP に対応）`);
    }

    const embedded = isJpeg
      ? await mergedPdf.embedJpg(await file.arrayBuffer())
      : isPng
        ? await mergedPdf.embedPng(await file.arrayBuffer())
        : await mergedPdf.embedPng(await convertImageFileToPngBytes(file));

    // Scale down very large images to reasonable PDF point dimensions while preserving aspect ratio
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(embedded.width, embedded.height, 1));
    const width = Math.max(1, embedded.width * scale);
    const height = Math.max(1, embedded.height * scale);

    const page = mergedPdf.addPage([width, height]);
    page.drawImage(embedded, { x: 0, y: 0, width, height });
  }

  const totalPages = mergedPdf.getPageCount();
  const addedPages = totalPages - beforePages;
  if (totalPages === 0) {
    throw new Error("追加可能なページがありませんでした");
  }

  const mergedBytes = await mergedPdf.save();
  const mergedFile = new File([new Uint8Array(mergedBytes)], outputFilename, {
    type: "application/pdf",
  });
  const { thumbnailBlob } = await extractPdfMetadataAndThumbnail(mergedFile);

  return { mergedFile, addedPages, totalPages, thumbnailBlob };
}
