import type { SectionType } from '../../../shared/types.ts';
import type { ExtractedBlock, ExtractedColumnCell } from '../document_processing/types.ts';

export interface ParsedAnswerKeyItem {
  sectionType: SectionType | 'unknown';
  questionNumber: number;
  correctAnswer: string | string[];
  acceptedAlternatives: string[];
  confidence: 'high' | 'uncertain';
  rawText: string;
}

export interface AnswerKeyExtractionResult {
  items: ParsedAnswerKeyItem[];
  hasExplicitSections: boolean;
  warnings: string[];
}

const CYRILLIC_LOOKALIKES: Record<string, string> = {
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

function normalizeHomoglyphs(val: string): string {
  return val.replace(/[АВСЕНІКМОРТХасеіорх]/g, (ch) => CYRILLIC_LOOKALIKES[ch] ?? ch);
}

export function normalizeSingleAnswer(raw: string): {
  primary: string;
  alternatives: string[];
} {
  const cleaned = normalizeHomoglyphs(raw)
    .trim()
    .replace(/^[.:),\-\s]+/, '')
    .replace(/[.;]+$/, '')
    .trim();
  if (!cleaned) {
    return { primary: '', alternatives: [] };
  }

  // Handle parenthetical optional parts anywhere in the answer:
  // e.g. "(the) library" -> "the library" / "library"
  //      "arm(s)" -> "arm" / "arms"
  //      "hair(-)dryer" -> "hairdryer" / "hair-dryer" / "hair dryer"
  if (/\([^)]+\)/.test(cleaned)) {
    const withContent = cleaned.replace(/\(([^)]+)\)/g, '$1').replace(/\s+/g, ' ').trim();
    const withoutContent = cleaned.replace(/\([^)]+\)/g, '').replace(/\s+/g, ' ').trim();
    const alts = new Set<string>();

    // Prefer leading optional word form ("the library") or base word ("arm", "hairdryer")
    const isLeadingOptional = /^\([^)]+\)\s+/.test(cleaned);
    const primary = isLeadingOptional ? withContent : withoutContent || withContent;
    if (withContent && withContent !== primary) alts.add(withContent);
    if (withoutContent && withoutContent !== primary) alts.add(withoutContent);

    // For optional hyphen like "hair(-)dryer", also accept space-separated "hair dryer"
    if (/\(-\)/.test(cleaned)) {
      const spaced = cleaned.replace(/\(-\)/g, ' ').replace(/\s+/g, ' ').trim();
      if (spaced && spaced !== primary) alts.add(spaced);
    }

    return { primary, alternatives: [...alts] };
  }

  // Handle slash-separated alternatives:
  // - Whole-phrase slash: "25 / twenty-five", "color / colour", "color/colour"
  // - Inline token slash in a phrase: "the/a period" -> "the period" / "a period"
  if (cleaned.includes('/')) {
    if (/\s+\/\s+/.test(cleaned) || !/\s/.test(cleaned)) {
      const parts = cleaned
        .split('/')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 1) {
        return { primary: parts[0], alternatives: parts.slice(1) };
      }
    } else {
      const words = cleaned.split(/\s+/);
      const slashIdx = words.findIndex((w) => w.includes('/') && !/^https?:/.test(w));
      if (slashIdx >= 0) {
        const variants = words[slashIdx]
          .split('/')
          .map((v) => v.trim())
          .filter(Boolean);
        if (variants.length > 1) {
          const expanded = variants.map((v) =>
            words.map((w, idx) => (idx === slashIdx ? v : w)).join(' ')
          );
          return { primary: expanded[0], alternatives: expanded.slice(1) };
        }
      }
    }
  }

  // Handle " or " alternatives: "car or bus"
  if (/\s+or\s+/i.test(cleaned)) {
    const parts = cleaned
      .split(/\s+or\s+/i)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return { primary: parts[0], alternatives: parts.slice(1) };
    }
  }

  return { primary: cleaned, alternatives: [] };
}

function parseAnswerPairsFromSegment(
  segment: string,
  currentSection: SectionType | 'unknown'
): { items: ParsedAnswerKeyItem[]; nextSection: SectionType | 'unknown' } {
  const items: ParsedAnswerKeyItem[] = [];
  let section = currentSection;
  const trimmed = segment.trim();
  if (!trimmed) return { items, nextSection: section };

  if (/\blistening\b/i.test(trimmed) && trimmed.length < 60 && !/^\d+[.)]/.test(trimmed)) {
    section = 'listening';
    // Strip the header word if there are answers on the same segment
    const after = trimmed.replace(/^.*?\blistening\b[:\s-]*/i, '').trim();
    if (!after) return { items, nextSection: section };
  } else if (/\breading\b/i.test(trimmed) && trimmed.length < 60 && !/^\d+[.)]/.test(trimmed)) {
    section = 'reading';
    const after = trimmed.replace(/^.*?\breading\b[:\s-]*/i, '').trim();
    if (!after) return { items, nextSection: section };
  }

  // Ignore pure Part headers like "Part 1" or "Part 2"
  if (/^(part|task|section)\s+\d+\s*:?$/i.test(trimmed)) {
    return { items, nextSection: section };
  }

  // Range answers like "15-16. B, E" or "21-22: A, D"
  const rangeMatch = trimmed.match(/^(\d{1,3})\s*[-–&]\s*(\d{1,3})\s*[.):\-\s]+\s*(.+)$/);
  if (rangeMatch) {
    const startNum = Number(rangeMatch[1]);
    const endNum = Number(rangeMatch[2]);
    const ansRaw = rangeMatch[3].trim();
    const multiTokens = ansRaw
      .split(/[\s,;&]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (endNum >= startNum && endNum - startNum <= 5) {
      for (let q = startNum; q <= endNum; q++) {
        items.push({
          sectionType: section,
          questionNumber: q,
          correctAnswer: multiTokens.length > 1 ? multiTokens : ansRaw,
          acceptedAlternatives: [],
          confidence: 'high',
          rawText: trimmed,
        });
      }
      return { items, nextSection: section };
    }
  }

  // Multiple pairs packed onto one line, or single pair with ., ), :, -, or comma ("23, C", "35.A", "35 . A")
  const multiPairRegex =
    /(?:^|\s)(\d{1,3})\s*(?:[.):\-]|,(?=\s*[A-Za-z0-9(]))\s*(.+?)(?=(?:\s+\d{1,3}\s*(?:[.):\-]|,(?=\s*[A-Za-z0-9(])))|$)/g;
  const matches = [...normalizeHomoglyphs(trimmed).matchAll(multiPairRegex)];
  if (matches.length > 0) {
    for (const m of matches) {
      const qNum = Number(m[1]);
      const ansBody = m[2].trim();
      if (!ansBody || qNum <= 0 || qNum > 200) continue;

      // Multiple-choice answer like "A, C" or "B & D"
      if (/^[A-H](?:\s*[,&]\s*[A-H])+$/i.test(ansBody)) {
        const letters = ansBody
          .split(/[,&]/)
          .map((l) => l.trim().toUpperCase())
          .filter(Boolean);
        items.push({
          sectionType: section,
          questionNumber: qNum,
          correctAnswer: letters,
          acceptedAlternatives: [],
          confidence: 'high',
          rawText: m[0].trim(),
        });
      } else {
        const { primary, alternatives } = normalizeSingleAnswer(ansBody);
        if (primary) {
          items.push({
            sectionType: section,
            questionNumber: qNum,
            correctAnswer: primary,
            acceptedAlternatives: alternatives,
            confidence: 'high',
            rawText: m[0].trim(),
          });
        }
      }
    }
    return { items, nextSection: section };
  }

  return { items, nextSection: section };
}

function clusterCellsIntoColumns(blocks: ExtractedBlock[]): string[][] {
  // Prefer answer-like cells first so centered column headers ("Listening", "Reading")
  // do not create extra spurious column anchors.
  const answerXStarts: number[] = [];
  const allXStarts: number[] = [];
  const isAnswerCell = /^\d{1,3}\s*(?:[.):\-]|,(?=\s*[A-Za-z0-9(]))/;

  for (const b of blocks) {
    if (b.cells && b.cells.length > 0) {
      for (const c of b.cells) {
        allXStarts.push(c.x);
        if (isAnswerCell.test(c.text.trim())) {
          answerXStarts.push(c.x);
        }
      }
    }
  }

  const seedXs = answerXStarts.length >= 2 ? answerXStarts : allXStarts;
  if (seedXs.length === 0) return [];

  seedXs.sort((a, b) => a - b);
  const anchors: number[] = [seedXs[0]];
  for (const x of seedXs) {
    if (x - anchors[anchors.length - 1] > 85) {
      anchors.push(x);
    }
  }

  const columns: string[][] = anchors.map(() => []);
  for (const b of blocks) {
    if (b.type === 'table' || b.type === 'image') continue;
    const cells: ExtractedColumnCell[] =
      b.cells && b.cells.length > 0 ? b.cells : [{ x: anchors[0], text: b.text }];
    for (const cell of cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let i = 0; i < anchors.length; i++) {
        const d = Math.abs(cell.x - anchors[i]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = i;
        }
      }
      columns[bestCol].push(cell.text);
    }
  }

  return columns.filter((col) => col.length > 0);
}

export function extractAnswerKeys(
  answerBlocks: ExtractedBlock[],
  listeningQuestionNumbers: number[],
  readingQuestionNumbers: number[]
): AnswerKeyExtractionResult {
  const items: ParsedAnswerKeyItem[] = [];
  const warnings: string[] = [];
  let hasExplicitSections = false;

  // 1. Handle explicit tables first (e.g. DOCX tables)
  const nonTableBlocks: ExtractedBlock[] = [];
  for (const block of answerBlocks) {
    if (block.type === 'table' && block.tableRows) {
      const rows = block.tableRows;
      if (rows.length === 0) continue;

      // Check if header row specifies Listening / Reading columns
      const headerRow = rows[0].map((c) => c.toLowerCase());
      const listeningCols = new Set<number>();
      const readingCols = new Set<number>();
      let hasHeaderRow = false;

      headerRow.forEach((cell, idx) => {
        if (/\blistening\b/i.test(cell)) {
          listeningCols.add(idx);
          hasHeaderRow = true;
          hasExplicitSections = true;
        } else if (/\breading\b/i.test(cell)) {
          readingCols.add(idx);
          hasHeaderRow = true;
          hasExplicitSections = true;
        }
      });

      const startRow = hasHeaderRow ? 1 : 0;

      // Process column by column to preserve column order
      const numCols = Math.max(...rows.map((r) => r.length));
      // Check if table is paired columns: [Q, Ans, Q, Ans] or [1. A, 16. B]
      let colIdx = 0;
      while (colIdx < numCols) {
        const isPairTable =
          !hasHeaderRow &&
          colIdx + 1 < numCols &&
          rows.slice(startRow).some((r) => /^\d{1,3}[.)]?$/.test((r[colIdx] || '').trim()));

        if (isPairTable) {
          let sec: SectionType | 'unknown' = 'unknown';
          for (let r = startRow; r < rows.length; r++) {
            const qCell = (rows[r][colIdx] || '').trim();
            const aCell = (rows[r][colIdx + 1] || '').trim();
            if (/\blistening\b/i.test(qCell)) {
              sec = 'listening';
              hasExplicitSections = true;
              continue;
            }
            if (/\breading\b/i.test(qCell)) {
              sec = 'reading';
              hasExplicitSections = true;
              continue;
            }
            if (/^\d{1,3}[.)]?$/.test(qCell) && aCell) {
              const res = parseAnswerPairsFromSegment(`${qCell.replace(/[.)]/g, '')}. ${aCell}`, sec);
              items.push(...res.items);
            }
          }
          colIdx += 2;
        } else {
          let sec: SectionType | 'unknown' = listeningCols.has(colIdx)
            ? 'listening'
            : readingCols.has(colIdx)
            ? 'reading'
            : 'unknown';
          for (let r = startRow; r < rows.length; r++) {
            const cell = (rows[r][colIdx] || '').trim();
            if (!cell) continue;
            const res = parseAnswerPairsFromSegment(cell, sec);
            sec = res.nextSection;
            if (sec !== 'unknown') hasExplicitSections = true;
            items.push(...res.items);
          }
          colIdx += 1;
        }
      }
    } else {
      nonTableBlocks.push(block);
    }
  }

  // 2. Process column-clustered text blocks
  const columns = clusterCellsIntoColumns(nonTableBlocks);
  if (columns.length > 1) {
    let sharedSection: SectionType | 'unknown' = 'unknown';
    for (const colLines of columns) {
      const colHasExplicitHeader = colLines.some((l) => /\b(listening|reading)\b/i.test(l));
      if (colHasExplicitHeader) {
        hasExplicitSections = true;
      }
      let colSection: SectionType | 'unknown' = colHasExplicitHeader ? 'unknown' : sharedSection;
      for (const line of colLines) {
        const res = parseAnswerPairsFromSegment(line, colSection);
        colSection = res.nextSection;
        if (colSection !== 'unknown') {
          hasExplicitSections = true;
          sharedSection = colSection;
        }
        items.push(...res.items);
      }
    }
  } else {
    let currentSection: SectionType | 'unknown' = 'unknown';
    for (const block of nonTableBlocks) {
      if (block.type === 'image') continue;
      const res = parseAnswerPairsFromSegment(block.text, currentSection);
      currentSection = res.nextSection;
      if (currentSection !== 'unknown') hasExplicitSections = true;
      items.push(...res.items);
    }
  }

  // 3. Disambiguate 'unknown' section assignments using question-number restart or section ranges
  const listeningSet = new Set(listeningQuestionNumbers);
  const readingSet = new Set(readingQuestionNumbers);

  let seenUnknownSection: SectionType = listeningQuestionNumbers.length > 0 ? 'listening' : 'reading';
  let prevUnknownQ = -1;

  for (const item of items) {
    if (item.sectionType === 'unknown') {
      // Detect restart (e.g., Listening 1-35 followed by Reading 1-35 without explicit heading)
      if (prevUnknownQ > 5 && item.questionNumber <= 3 && seenUnknownSection === 'listening' && readingQuestionNumbers.length > 0) {
        seenUnknownSection = 'reading';
        warnings.push(
          'Answer key did not explicitly label Listening vs Reading; inferred split where question numbering restarted at 1.'
        );
      } else if (
        !listeningSet.has(item.questionNumber) &&
        readingSet.has(item.questionNumber)
      ) {
        item.sectionType = 'reading';
        prevUnknownQ = item.questionNumber;
        continue;
      } else if (
        listeningSet.has(item.questionNumber) &&
        !readingSet.has(item.questionNumber)
      ) {
        item.sectionType = 'listening';
        prevUnknownQ = item.questionNumber;
        continue;
      }

      item.sectionType = seenUnknownSection;
      if (listeningSet.has(item.questionNumber) && readingSet.has(item.questionNumber) && !hasExplicitSections) {
        item.confidence = 'uncertain';
      }
      prevUnknownQ = item.questionNumber;
    }
  }

  return {
    items,
    hasExplicitSections,
    warnings,
  };
}
