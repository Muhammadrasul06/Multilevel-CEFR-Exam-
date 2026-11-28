import crypto from 'node:crypto';
import { PNG } from 'pngjs';
import type {
  ExtractedBlock,
  ExtractedColumnCell,
  ExtractedDocument,
  ExtractedLine,
  ExtractedPage,
  ExtractedRawAsset,
  ExtractedTextItem,
} from '../document_processing/types.ts';

interface PdfJsImageObj {
  width: number;
  height: number;
  kind?: number; // 1 = GRAYSCALE_1BPP, 2 = RGB_24BPP, 3 = RGBA_32BPP
  data: Uint8Array | Uint8ClampedArray;
}

const CYRILLIC_HOMOGLYPHS: Record<string, string> = {
  А: 'A',
  В: 'B',
  С: 'C',
  Е: 'E',
  Н: 'H',
  І: 'I',
  К: 'K',
  М: 'M',
  О: 'O',
  Р: 'P',
  Т: 'T',
  Х: 'X',
  а: 'a',
  с: 'c',
  е: 'e',
  і: 'i',
  о: 'o',
  р: 'p',
  х: 'x',
};

export function normalizeCyrillicHomoglyphs(input: string): string {
  return input.replace(/[АВСЕНІКМОРТХасеіорх]/g, (ch) => CYRILLIC_HOMOGLYPHS[ch] ?? ch);
}

function multiplyMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function isTranslucentShadowImage(img: PdfJsImageObj): boolean {
  const { width, height, kind, data } = img;
  const pixelCount = width * height;
  if (kind !== 3 || data.length !== pixelCount * 4 || pixelCount === 0) {
    return false;
  }

  // Sample up to ~2500 evenly spaced pixels; true PDF drop-shadows are dark/black with soft alpha
  const step = Math.max(1, Math.floor(pixelCount / 2500));
  let sampled = 0;
  let translucent = 0;
  let darkRgb = 0;
  for (let p = 0; p < pixelCount; p += step) {
    const idx = p * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    sampled++;
    if (a < 215) {
      translucent++;
    }
    if (r < 110 && g < 110 && b < 110) {
      darkRgb++;
    }
  }
  return sampled > 0 && translucent / sampled >= 0.85 && darkRgb / sampled >= 0.7;
}

function encodePdfImageToPng(img: PdfJsImageObj): Buffer | null {
  const { width, height, kind, data } = img;
  if (!width || !height || !data || width < 32 || height < 32) {
    return null;
  }
  if (isTranslucentShadowImage(img)) {
    return null;
  }

  const png = new PNG({ width, height });
  const pixelCount = width * height;

  if (kind === 3 || data.length === pixelCount * 4) {
    for (let i = 0; i < pixelCount * 4; i++) {
      png.data[i] = data[i];
    }
  } else if (kind === 2 || data.length === pixelCount * 3) {
    for (let p = 0; p < pixelCount; p++) {
      const s = p * 3;
      const d = p * 4;
      png.data[d] = data[s];
      png.data[d + 1] = data[s + 1];
      png.data[d + 2] = data[s + 2];
      png.data[d + 3] = 255;
    }
  } else if (kind === 1) {
    // 1-bit grayscale packed bytes
    for (let y = 0; y < height; y++) {
      const rowByteOffset = y * Math.ceil(width / 8);
      for (let x = 0; x < width; x++) {
        const byteVal = data[rowByteOffset + (x >> 3)] ?? 0;
        const bit = (byteVal >> (7 - (x & 7))) & 1;
        const lum = bit ? 255 : 0;
        const d = (y * width + x) * 4;
        png.data[d] = lum;
        png.data[d + 1] = lum;
        png.data[d + 2] = lum;
        png.data[d + 3] = 255;
      }
    }
  } else if (data.length === pixelCount) {
    for (let p = 0; p < pixelCount; p++) {
      const lum = data[p];
      const d = p * 4;
      png.data[d] = lum;
      png.data[d + 1] = lum;
      png.data[d + 2] = lum;
      png.data[d + 3] = 255;
    }
  } else {
    return null;
  }

  return PNG.sync.write(png);
}

function clusterItemsIntoLines(
  items: ExtractedTextItem[],
  pageNumber: number
): ExtractedLine[] {
  if (items.length === 0) return [];

  // PDF y-coordinates increase from bottom to top; sort descending by y, then ascending by x
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) <= 4.0) {
      return a.x - b.x;
    }
    return b.y - a.y;
  });

  const rows: ExtractedTextItem[][] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - item.y) <= Math.max(4.0, item.fontSize * 0.35)) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  const lines: ExtractedLine[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const cells: ExtractedColumnCell[] = [];
    let currentCellText = '';
    let currentCellX = row[0].x;
    let prevEnd = row[0].x;

    let fullLine = '';
    for (let i = 0; i < row.length; i++) {
      const it = row[i];
      const gap = it.x - prevEnd;
      if (i > 0) {
        if (gap > Math.max(15, it.fontSize * 1.25)) {
          // Separate column cell
          cells.push({ x: currentCellX, text: currentCellText.trim() });
          currentCellText = it.text;
          currentCellX = it.x;
          fullLine += '   ' + it.text;
        } else if (gap > Math.max(1.2, it.fontSize * 0.12)) {
          currentCellText += ' ' + it.text;
          fullLine += ' ' + it.text;
        } else {
          currentCellText += it.text;
          fullLine += it.text;
        }
      } else {
        currentCellText = it.text;
        fullLine = it.text;
      }
      const itemWidth = it.width > 0 ? it.width : it.text.length * it.fontSize * 0.42;
      prevEnd = it.x + itemWidth;
    }
    if (currentCellText.trim()) {
      cells.push({ x: currentCellX, text: currentCellText.trim() });
    }

    const cleaned = fullLine.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;

    const avgFontSize =
      row.reduce((sum, it) => sum + (it.fontSize || 11), 0) / row.length;
    const isBold = row.some((it) => /bold|black|heavy|semibold/i.test(it.fontName));

    lines.push({
      text: cleaned,
      pageNumber,
      x: row[0].x,
      y: row[0].y,
      width: Math.max(...row.map((r) => r.x + r.width)) - row[0].x,
      height: Math.max(...row.map((r) => r.height || r.fontSize)),
      fontSize: avgFontSize,
      isBold,
      cells,
    });
  }

  return lines;
}

function isDecorativeCoverOrEndsheet(page: ExtractedPage, totalPages: number): boolean {
  if (totalPages <= 2) return false;
  if (page.pageNumber > 2 && page.pageNumber < totalPages) return false;

  const lines = page.lines.map((l) => l.text.trim()).filter(Boolean);
  const fullText = lines.join(' ').trim();
  const wordCount = fullText ? fullText.split(/\s+/).length : 0;

  if (/\b(?:part|task)\s+\d+\b/i.test(fullText)) return false;
  if (/\bpaper\s+\d+\b/i.test(fullText)) return false;
  if (/\banswer\s*keys?\b/i.test(fullText)) return false;
  if (lines.some((l) => /^\d{1,3}\s*[.)]\s+/.test(l))) return false;
  if (/\bquestions?\s+\d+\s*[-–]\s*\d+/i.test(fullText)) return false;

  if (/^(?:thank you!?|end of test|end of examination)$/i.test(fullText)) {
    return true;
  }

  // Front cover graphic page with title/edition badge + background artwork, no actual section questions
  if (
    page.pageNumber <= 2 &&
    wordCount <= 16 &&
    (page.imageTempIds.length > 0 || /\bmock\s+\d+\b/i.test(fullText)) &&
    !/^(?:listening|reading)$/i.test(fullText)
  ) {
    return true;
  }

  return false;
}

async function runOcrOnImage(buffer: Buffer): Promise<string> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const result = await worker.recognize(buffer);
    return result.data.text || '';
  } finally {
    await worker.terminate();
  }
}

export async function extractPdfDocument(
  buffer: Buffer,
  originalFilename: string
): Promise<ExtractedDocument> {
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const pages: ExtractedPage[] = [];
  const allAssets: ExtractedRawAsset[] = [];
  const fontSizes: number[] = [];

  for (let p = 1; p <= pageCount; p++) {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();

    const items: ExtractedTextItem[] = [];
    for (const rawItem of textContent.items) {
      if (!('str' in rawItem) || typeof rawItem.str !== 'string') continue;
      const text = normalizeCyrillicHomoglyphs(rawItem.str);
      if (!text.trim()) continue;
      const tx = rawItem.transform;
      const fontSize = Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || 11;
      fontSizes.push(fontSize);
      items.push({
        text,
        x: tx[4],
        y: tx[5],
        width: rawItem.width || 0,
        height: rawItem.height || fontSize,
        fontSize,
        fontName: 'fontName' in rawItem ? String(rawItem.fontName || '') : '',
      });
    }

    const lines = clusterItemsIntoLines(items, p);
    const pageImageIds: string[] = [];

    // Extract embedded raster images while tracking CTM affine coordinates
    try {
      const opList = await page.getOperatorList();
      const OPS = pdfjsLib.OPS;
      const seenNames = new Set<string>();
      let ctm = [1, 0, 0, 1, 0, 0];
      const ctmStack: number[][] = [];

      for (let i = 0; i < opList.fnArray.length; i++) {
        const fn = opList.fnArray[i];
        const args = opList.argsArray[i];

        if (fn === OPS.save) {
          ctmStack.push([...ctm]);
          continue;
        }
        if (fn === OPS.restore) {
          ctm = ctmStack.pop() ?? [1, 0, 0, 1, 0, 0];
          continue;
        }
        if (fn === OPS.transform && Array.isArray(args) && args.length >= 6) {
          ctm = multiplyMatrix(ctm, args as number[]);
          continue;
        }

        if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) {
          const objName = String(args?.[0] ?? '');
          if (!objName || seenNames.has(objName)) continue;
          seenNames.add(objName);

          const imgObj = await new Promise<PdfJsImageObj | null>((resolve) => {
            try {
              if (page.objs.has(objName)) {
                resolve(page.objs.get(objName) as PdfJsImageObj);
              } else {
                page.objs.get(objName, (data: unknown) => {
                  resolve((data as PdfJsImageObj) ?? null);
                });
                setTimeout(() => resolve(null), 500);
              }
            } catch {
              resolve(null);
            }
          });

          if (imgObj) {
            const pngBuf = encodePdfImageToPng(imgObj);
            if (pngBuf) {
              const renderWidth = Math.hypot(ctm[0], ctm[1]);
              const renderHeight = Math.hypot(ctm[2], ctm[3]);
              const bboxX = Math.min(ctm[4], ctm[4] + ctm[0]);
              const bboxY = Math.min(ctm[5], ctm[5] + ctm[3]);

              const tempId = `img_p${p}_${crypto.randomUUID().slice(0, 8)}`;
              pageImageIds.push(tempId);
              allAssets.push({
                tempId,
                assetType: 'image',
                filename: `page_${p}_${pageImageIds.length}.png`,
                mimeType: 'image/png',
                buffer: pngBuf,
                pageNumber: p,
                width: imgObj.width,
                height: imgObj.height,
                x: Number(bboxX.toFixed(2)),
                y: Number(bboxY.toFixed(2)),
                renderWidth: Number(renderWidth.toFixed(2)),
                renderHeight: Number(renderHeight.toFixed(2)),
              });
            }
          }
        } else if (fn === OPS.paintInlineImageXObject) {
          const imgObj = args?.[0] as PdfJsImageObj | undefined;
          if (imgObj) {
            const pngBuf = encodePdfImageToPng(imgObj);
            if (pngBuf) {
              const renderWidth = Math.hypot(ctm[0], ctm[1]);
              const renderHeight = Math.hypot(ctm[2], ctm[3]);
              const bboxX = Math.min(ctm[4], ctm[4] + ctm[0]);
              const bboxY = Math.min(ctm[5], ctm[5] + ctm[3]);

              const tempId = `img_p${p}_${crypto.randomUUID().slice(0, 8)}`;
              pageImageIds.push(tempId);
              allAssets.push({
                tempId,
                assetType: 'image',
                filename: `page_${p}_${pageImageIds.length}.png`,
                mimeType: 'image/png',
                buffer: pngBuf,
                pageNumber: p,
                width: imgObj.width,
                height: imgObj.height,
                x: Number(bboxX.toFixed(2)),
                y: Number(bboxY.toFixed(2)),
                renderWidth: Number(renderWidth.toFixed(2)),
                renderHeight: Number(renderHeight.toFixed(2)),
              });
            }
          }
        }
      }
    } catch {
      // Non-fatal: continue with extracted text if operator list inspection fails on exotic PDF
    }

    pages.push({
      pageNumber: p,
      width: viewport.width,
      height: viewport.height,
      lines,
      rawText: lines.map((l) => l.text).join('\n'),
      imageTempIds: pageImageIds,
      ocrApplied: false,
    });
  }

  // Strip repeated running headers/footers across pages (e.g., "BAGDAD 2024")
  if (pageCount >= 4) {
    const headerCounts = new Map<string, number>();
    for (const page of pages) {
      const seenOnPage = new Set<string>();
      for (const line of page.lines) {
        const isTopOrBottom = line.y >= page.height - 95 || line.y <= 42;
        if (!isTopOrBottom) continue;
        const norm = line.text.trim();
        if (norm.length > 45 || /^(?:part|paper|extract)\b/i.test(norm) || /^\d+[.)]/.test(norm)) {
          continue;
        }
        if (!seenOnPage.has(norm)) {
          seenOnPage.add(norm);
          headerCounts.set(norm, (headerCounts.get(norm) ?? 0) + 1);
        }
      }
    }
    const minRepeat = Math.max(3, Math.floor(pageCount * 0.35));
    const repeatedHeaders = new Set<string>(
      [...headerCounts.entries()].filter(([, cnt]) => cnt >= minRepeat).map(([txt]) => txt)
    );
    if (repeatedHeaders.size > 0) {
      for (const page of pages) {
        page.lines = page.lines.filter(
          (l) => !((l.y >= page.height - 95 || l.y <= 42) && repeatedHeaders.has(l.text.trim()))
        );
        page.rawText = page.lines.map((l) => l.text).join('\n');
      }
    }
  }

  // Detect decorative front covers / thank-you endsheets BEFORE OCR and block building
  let coverTitleHint: string | null = null;
  for (const page of pages) {
    if (isDecorativeCoverOrEndsheet(page, pageCount)) {
      page.isDecorativeCover = true;
      const mockMatch = page.rawText.match(/\b(CEFR\s+Mock\s+\d+|Mock\s+\d+)\b/i);
      if (mockMatch && !coverTitleHint) {
        coverTitleHint = mockMatch[1].replace(/\s+/g, ' ').trim();
      }
    }
  }

  // Filter decorative cover images out of allAssets so they aren't attached to exams
  const decorativeImageIds = new Set<string>();
  for (const page of pages) {
    if (page.isDecorativeCover) {
      for (const id of page.imageTempIds) {
        decorativeImageIds.add(id);
      }
      page.imageTempIds = [];
    }
  }
  const filteredAssets = allAssets.filter((a) => !decorativeImageIds.has(a.tempId));

  // OCR Fallback for scanned / image-based pages (skip visual numbered card grids & decorative covers)
  let ocrUsed = false;
  let ocrStatus: string | null = null;
  let ocrSuccessPages = 0;
  let ocrFailedPages = 0;

  for (const page of pages) {
    if (page.isDecorativeCover) continue;
    const charCount = page.rawText.replace(/\s+/g, '').length;
    const numericCellCount = page.lines.reduce(
      (cnt, l) =>
        cnt + l.cells.filter((c) => /^\d{1,3}$/.test(c.text.trim())).length,
      0
    );
    const isNumberedCardGrid = numericCellCount >= 2 && page.imageTempIds.length >= 2;

    if (charCount < 35 && page.imageTempIds.length > 0 && !isNumberedCardGrid) {
      ocrUsed = true;
      const pageTexts: string[] = [];
      for (const tempId of page.imageTempIds) {
        const asset = filteredAssets.find((a) => a.tempId === tempId);
        if (!asset) continue;
        try {
          const text = normalizeCyrillicHomoglyphs(await runOcrOnImage(asset.buffer));
          if (text.trim()) {
            pageTexts.push(text);
          }
        } catch {
          ocrFailedPages++;
        }
      }
      if (pageTexts.length > 0) {
        ocrSuccessPages++;
        page.ocrApplied = true;
        const combined = pageTexts.join('\n');
        page.rawText = combined;
        page.lines = combined
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((text, idx) => ({
            text,
            pageNumber: page.pageNumber,
            x: 40,
            y: page.height - idx * 16,
            width: page.width - 80,
            height: 14,
            fontSize: 11,
            cells: [{ x: 40, text }],
          }));
      } else {
        ocrFailedPages++;
      }
    }
  }

  if (ocrUsed) {
    if (ocrFailedPages > 0 && ocrSuccessPages === 0) {
      ocrStatus = 'failed';
    } else if (ocrFailedPages > 0) {
      ocrStatus = 'partial';
    } else {
      ocrStatus = 'completed';
    }
  }

  // Determine median body font size for heading detection
  const sortedFonts = [...fontSizes].sort((a, b) => a - b);
  const medianFont = sortedFonts.length
    ? sortedFonts[Math.floor(sortedFonts.length / 2)]
    : 11;

  // Build ordered ExtractedBlocks preserving page association, coordinates, & multi-column cells
  const blocks: ExtractedBlock[] = [];
  for (const page of pages) {
    if (page.isDecorativeCover) continue;

    for (const line of page.lines) {
      const isHeading =
        line.fontSize >= medianFont * 1.18 ||
        (Boolean(line.isBold) &&
          line.text.length < 90 &&
          /^(PART|SECTION|PAPER\s+\d+|LISTENING|READING|ANSWER KEY|TAPESCRIPT|MOCK)/i.test(
            line.text
          ));

      blocks.push({
        type: isHeading ? 'heading' : 'paragraph',
        pageNumber: page.pageNumber,
        text: line.text,
        headingLevel: isHeading ? 2 : undefined,
        isBold: line.isBold,
        fontSize: line.fontSize,
        x: line.x,
        y: line.y,
        width: line.width,
        height: line.height,
        cells: line.cells.length >= 2 ? line.cells : undefined,
      });
    }

    // Attach page images after page text with their exact CTM bounding box
    for (const tempId of page.imageTempIds) {
      const asset = filteredAssets.find((a) => a.tempId === tempId);
      blocks.push({
        type: 'image',
        pageNumber: page.pageNumber,
        text: `[Image from page ${page.pageNumber}]`,
        assetTempId: tempId,
        x: asset?.x,
        y: asset?.y,
        width: asset?.renderWidth,
        height: asset?.renderHeight,
      });
    }
  }

  const firstHeading = blocks.find(
    (b) => b.type !== 'image' && b.text.length > 3 && b.text.length < 120
  );

  return {
    format: 'pdf',
    originalFilename,
    titleGuess: coverTitleHint || (firstHeading ? firstHeading.text : null),
    pageCount,
    pages,
    blocks,
    assets: filteredAssets,
    ocrUsed,
    ocrStatus,
  };
}
