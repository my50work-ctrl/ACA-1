import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerConfigured = false;

function ensurePdfWorker(): void {
  if (workerConfigured) return;
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerConfigured = true;
  } catch {
    // Fallback gracefully if worker setup fails in unusual environments
  }
}

interface PositionedText {
  str: string;
  x: number;
  y: number;
}

/**
 * Extract structured line-by-line text from a PDF ArrayBuffer in the browser using pdfjs-dist.
 * Groups text items by approximate Y coordinate and sorts left-to-right by X so tabular VAT
 * invoice rows stay intact on single lines.
 */
export async function extractTextFromPdfBuffer(buffer: ArrayBuffer): Promise<string> {
  ensurePdfWorker();
  // Clone bytes because pdf.js may detach the passed ArrayBuffer when sending to worker
  const copy = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({ data: copy });
  const pdf = await loadingTask.promise;
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const items: PositionedText[] = [];

    for (const raw of textContent.items) {
      if (!('str' in raw)) continue;
      const s = raw.str.trim();
      if (!s) continue;
      const transform = raw.transform;
      const x = Array.isArray(transform) ? Number(transform[4]) || 0 : 0;
      const y = Array.isArray(transform) ? Number(transform[5]) || 0 : 0;
      items.push({ str: s, x, y });
    }

    // Sort top-to-bottom (higher Y first in PDF coordinates), then left-to-right (lower X first)
    items.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
      return a.x - b.x;
    });

    const lines: string[] = [];
    let currentLineY: number | null = null;
    let currentTokens: string[] = [];

    for (const item of items) {
      if (currentLineY === null || Math.abs(item.y - currentLineY) <= 4) {
        currentTokens.push(item.str);
        if (currentLineY === null) currentLineY = item.y;
      } else {
        if (currentTokens.length > 0) lines.push(currentTokens.join(' '));
        currentLineY = item.y;
        currentTokens = [item.str];
      }
    }
    if (currentTokens.length > 0) {
      lines.push(currentTokens.join(' '));
    }

    pageTexts.push(lines.join('\n'));
  }

  return pageTexts.join('\n');
}
