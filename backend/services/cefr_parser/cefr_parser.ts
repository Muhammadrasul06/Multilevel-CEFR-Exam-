import crypto from 'node:crypto';
import type {
  AnswerKeyEntry,
  AssetRecord,
  CandidatePart,
  CandidateQuestion,
  CandidateQuestionGroup,
  CandidateSection,
  ConversionWarning,
  ExamSettings,
  PreviewExamination,
  QuestionMetadata,
  QuestionOption,
  QuestionType,
  SCHEMA_VERSION,
  SectionType,
  SourceFormat,
} from '../../../shared/types.ts';
import type { ExtractedBlock, ExtractedDocument, ExtractedPage } from '../document_processing/types.ts';
import { extractAnswerKeys } from '../answer_key_extractor/answer_key_extractor.ts';

interface CoverMetadataHints {
  listeningTimeLimitSeconds: number | null;
  readingTimeLimitSeconds: number | null;
  audioMaxPlays: number | null;
}

interface RawSectionSplit {
  title: string;
  listeningBlocks: ExtractedBlock[];
  readingBlocks: ExtractedBlock[];
  answerKeyBlocks: ExtractedBlock[];
  hints: CoverMetadataHints;
}

const DEFAULT_SETTINGS: ExamSettings = {
  listening_time_limit_seconds: 35 * 60,
  reading_time_limit_seconds: 60 * 60,
  section_order: ['listening', 'reading'],
  auto_submit_on_timeout: true,
  audio_max_plays: null,
  allow_audio_seek: true,
};

const SECTION_LISTENING_RE =
  /^(?:(?:section|paper)\s*\d*\s*[:.-]?\s*)?listening(?:\s+comprehension|\s+test|\s+section|\s+paper)?$/i;
const SECTION_READING_RE =
  /^(?:(?:section|paper)\s*\d*\s*[:.-]?\s*)?reading(?:\s+comprehension|\s+test|\s+section|\s+paper)?$/i;
const ANSWER_KEY_HEADING_RE =
  /^(?:answer\s*keys?|answers|key\s+to\s+the\s+test|listening\s+and\s+reading\s+answer\s+keys?)$/i;
const TAPESCRIPT_HEADING_RE =
  /^(?:tape\s*scripts?|audio\s*scripts?|listening\s+scripts?|transcripts?)$/i;
const PART_HEADING_RE = /^(?:part|task)\s+(\d+|one|two|three|four|five|six)\b(.*)$/i;
const GROUP_RANGE_HEADING_RE = /^for\s+questions?\s+(\d+)\s*[-–to]+\s*(\d+)\b/i;
const EXTRACT_HEADING_RE = /^extract\s+(one|two|three|four|five|\d+)\b/i;

function isSectionListeningHeader(text: string): boolean {
  const t = text.trim();
  if (t.length > 65) return false;
  return (
    SECTION_LISTENING_RE.test(t) ||
    /^listening\s+test\b/i.test(t) ||
    /^paper\s+\d+\s*:\s*listening\b/i.test(t)
  );
}

function isSectionReadingHeader(text: string): boolean {
  const t = text.trim();
  if (t.length > 65) return false;
  return (
    SECTION_READING_RE.test(t) ||
    /^reading\s+test\b/i.test(t) ||
    /^paper\s+\d+\s*:\s*reading\b/i.test(t)
  );
}

function isAnswerKeyHeader(text: string): boolean {
  const t = text.trim();
  if (t.length > 70) return false;
  return ANSWER_KEY_HEADING_RE.test(t) || /\banswer\s*keys?\b/i.test(t);
}

function isTapescriptHeader(text: string): boolean {
  const t = text.trim();
  if (t.length > 60) return false;
  return TAPESCRIPT_HEADING_RE.test(t);
}

function detectSectionCoverPage(page: ExtractedPage): {
  sectionType: SectionType;
  timeLimitSeconds: number | null;
  maxPlays: number | null;
} | null {
  const fullText = page.rawText || page.lines.map((l) => l.text).join('\n');
  const lower = fullText.toLowerCase();

  const hasPaperHeader = /\bpaper\s+\d+\s*:\s*(listening|reading)\b/i.test(fullText);
  const hasConsistsOf = /\bthe\s+(?:listening|reading)\s+paper\s+consists\s+of\b/i.test(fullText);
  const hasTocRanges = /\bpart\s+\d+\s*:\s*questions?\s+\d+\s*[-–]\s*\d+/i.test(fullText);
  const hasInvigilatorRules = /\b(?:do not open|question paper|invigilator|printed pages)\b/i.test(lower);
  const hasActualQuestions = page.lines.some((l) => /^[A-L][.)]\s+\S+/.test(l.text.trim()));

  if (hasActualQuestions) return null;
  if (!(hasPaperHeader && (hasConsistsOf || hasTocRanges || hasInvigilatorRules)) && !(hasConsistsOf && hasTocRanges)) {
    return null;
  }

  let sectionType: SectionType = 'reading';
  if (/paper\s+\d+\s*:\s*listening|listening\s+paper\s+consists/i.test(fullText)) {
    sectionType = 'listening';
  }

  let timeLimitSeconds: number | null = null;
  const minMatch = fullText.match(/total\s+(?:listening\s+)?time(?:\s+allowed)?\s*:\s*(?:approx\.?\s*)?(\d+)\s*minutes?/i);
  const hrMatch = fullText.match(/total\s+time(?:\s+allowed)?\s*:\s*(\d+)\s*hours?/i);
  if (minMatch) {
    timeLimitSeconds = Number(minMatch[1]) * 60;
  } else if (hrMatch) {
    timeLimitSeconds = Number(hrMatch[1]) * 3600;
  }

  let maxPlays: number | null = null;
  if (/hear\s+each\s+(?:recording|sentence|extract|track)\s+twice/i.test(lower)) {
    maxPlays = 2;
  } else if (/hear\s+each\s+(?:recording|sentence|extract|track)\s+once/i.test(lower)) {
    maxPlays = 1;
  }

  return { sectionType, timeLimitSeconds, maxPlays };
}

function splitDocumentSections(doc: ExtractedDocument): RawSectionSplit {
  const blocks = doc.blocks;
  const hints: CoverMetadataHints = {
    listeningTimeLimitSeconds: null,
    readingTimeLimitSeconds: null,
    audioMaxPlays: null,
  };

  // Identify dedicated cover/rules pages (e.g., PAPER 1: LISTENING / PAPER 2: READING TOC pages)
  const coverPageMap = new Map<number, SectionType>();
  for (const page of doc.pages) {
    const coverInfo = detectSectionCoverPage(page);
    if (coverInfo) {
      coverPageMap.set(page.pageNumber, coverInfo.sectionType);
      if (coverInfo.sectionType === 'listening') {
        if (coverInfo.timeLimitSeconds) hints.listeningTimeLimitSeconds = coverInfo.timeLimitSeconds;
        if (coverInfo.maxPlays) hints.audioMaxPlays = coverInfo.maxPlays;
      } else {
        if (coverInfo.timeLimitSeconds) hints.readingTimeLimitSeconds = coverInfo.timeLimitSeconds;
      }
    }
  }

  let title = doc.originalFilename.replace(/\.(pdf|docx)$/i, '');
  if (
    doc.titleGuess &&
    !/o‘zbekiston|bagdad|respublikasi|state testing centre/i.test(doc.titleGuess)
  ) {
    title = doc.titleGuess;
  } else {
    for (let i = 0; i < Math.min(blocks.length, 10); i++) {
      const b = blocks[i];
      if (b.type === 'image' || coverPageMap.has(b.pageNumber)) continue;
      const t = b.text.trim();
      if (
        t.length >= 4 &&
        t.length <= 100 &&
        !isSectionListeningHeader(t) &&
        !isSectionReadingHeader(t) &&
        !PART_HEADING_RE.test(t) &&
        !/^questions?\s+\d+/i.test(t)
      ) {
        title = t;
        break;
      }
    }
  }

  const listeningBlocks: ExtractedBlock[] = [];
  const readingBlocks: ExtractedBlock[] = [];
  const answerKeyBlocks: ExtractedBlock[] = [];

  type Mode = 'preamble' | 'listening' | 'reading' | 'tapescript' | 'answer_key';
  let mode: Mode = 'preamble';

  for (const block of blocks) {
    const coverSec = coverPageMap.get(block.pageNumber);
    if (coverSec) {
      if (mode !== 'answer_key') {
        mode = coverSec;
      }
      continue;
    }

    if (block.type !== 'image') {
      const txt = block.text.trim();
      if (isAnswerKeyHeader(txt)) {
        mode = 'answer_key';
        continue;
      }
      if (isTapescriptHeader(txt)) {
        mode = 'tapescript';
        continue;
      }
      if (mode !== 'answer_key' && isSectionListeningHeader(txt)) {
        mode = 'listening';
        continue;
      }
      if (mode !== 'answer_key' && isSectionReadingHeader(txt)) {
        mode = 'reading';
        continue;
      }
      if (mode === 'preamble' && PART_HEADING_RE.test(txt)) {
        mode = 'listening';
      }
    }

    if (mode === 'listening') {
      listeningBlocks.push(block);
    } else if (mode === 'reading') {
      readingBlocks.push(block);
    } else if (mode === 'answer_key') {
      answerKeyBlocks.push(block);
    }
  }

  if (listeningBlocks.length === 0 && readingBlocks.length === 0) {
    const bodyBlocks = blocks.filter(
      (b) => !coverPageMap.has(b.pageNumber) && !isAnswerKeyHeader(b.text)
    );
    const allText = bodyBlocks.map((b) => b.text).join(' ');
    if (
      /\bhear\b|\brecording\b|\bspeaker\b/i.test(allText) &&
      !/\bread the (?:text|passage|article)\b/i.test(allText)
    ) {
      listeningBlocks.push(...bodyBlocks);
    } else {
      readingBlocks.push(...bodyBlocks);
    }
  }

  return { title, listeningBlocks, readingBlocks, answerKeyBlocks, hints };
}

function detectQuestionType(
  instructions: string,
  hasOptions: boolean,
  hasMapOrImage: boolean,
  questionTexts: string[],
  optionBank: QuestionOption[],
  hasInlineCloze: boolean
): { type: QuestionType; maxSelections: number | null; wordLimit: string | null } {
  const instr = instructions.toLowerCase();

  let wordLimit: string | null = null;
  const wordLimitMatch = instructions.match(
    /(?:write\s+)?(no more than\s+(?:one|two|three|\d+)\s+words?(?:\s+and\s*\/\s*or\s+a\s+number|\s+and\/or\s+a\s+number)?|one word(?:\s+and\s*\/\s*or\s+a\s+number|\s+and\/or\s+a\s+number)?)/i
  );
  if (wordLimitMatch) {
    wordLimit = wordLimitMatch[1].replace(/\s+/g, ' ').trim();
  }

  // Map / Diagram / Plan labeling
  if (
    /\b(?:label\s+(?:the\s+)?(?:map|plan|diagram|places)|map\s+below|plan\s+below|diagram\s+below|on\s+the\s+map)\b/i.test(
      instr
    ) ||
    (hasMapOrImage && !hasOptions && optionBank.length > 0 && /\b(?:map|plan|diagram|location)\b/i.test(instr))
  ) {
    return { type: 'map_labeling', maxSelections: null, wordLimit };
  }

  // Multiple choice (select 2 or 3)
  const multiMatch = instr.match(/choose\s+(two|three|four|2|3|4)\s+(?:letters|options|answers|statements)/i);
  if (multiMatch) {
    const countMap: Record<string, number> = { two: 2, '2': 2, three: 3, '3': 3, four: 4, '4': 4 };
    return {
      type: 'multiple_choice',
      maxSelections: countMap[multiMatch[1].toLowerCase()] ?? 2,
      wordLimit: null,
    };
  }

  // Gap filling / sentence / note / table completion
  const hasBlankMarkers =
    hasInlineCloze ||
    questionTexts.some((t) => /_{3,}|…{2,}|\.{4,}|\[\d+\]|\(\d+\)\s*_{2,}|\{\{gap:\d+\}\}/.test(t));
  if (
    /\b(?:complete\s+the\s+(?:notes|summary|sentences|table|form|text|gaps)|fill\s+in\s+(?:each|the)\s+(?:gap|missing)|write\s+(?:no more than\s+)?one\s+word|write\s+no\s+more\s+than)\b/i.test(
      instr
    ) ||
    (!hasOptions && hasBlankMarkers)
  ) {
    return { type: 'gap_fill', maxSelections: null, wordLimit };
  }

  // Matching (speakers, headings, statements, features, ads)
  if (
    /\b(?:match|which\s+(?:speaker|person|paragraph|text|section|writer)|list\s+of\s+headings|choose\s+(?:your\s+answers\s+|the\s+correct\s+heading\s+)?from\s+the\s+(?:box|list)|statements\s+a\s*[-–]\s*[f-l]|decide\s+which\s+text\s+matches)\b/i.test(
      instr
    ) ||
    (!hasOptions && optionBank.length >= 3)
  ) {
    return { type: 'matching', maxSelections: null, wordLimit: null };
  }

  // Single choice (including TRUE / FALSE / NOT GIVEN or A / B / C / D)
  if (
    hasOptions ||
    /\b(?:choose\s+the\s+correct\s+(?:letter|answer|reply)|true\s*[,/]\s*false|statements\s+agree)\b/i.test(instr)
  ) {
    return { type: 'single_choice', maxSelections: 1, wordLimit: null };
  }

  if (/\b(?:short\s+answer|answer\s+the\s+(?:following\s+)?questions)\b/i.test(instr)) {
    return { type: 'short_answer', maxSelections: null, wordLimit };
  }

  return { type: hasBlankMarkers ? 'gap_fill' : 'short_answer', maxSelections: null, wordLimit };
}

function isLikelyPassageParagraph(text: string, sectionType: SectionType): boolean {
  if (sectionType !== 'reading') return false;
  const trimmed = text.trim();
  if (/^\d{1,3}[.)]\s+/.test(trimmed)) return false;
  if (/^[A-L][.)]\s+/.test(trimmed)) return false;
  if (/^(?:part|task|questions?|for\s+questions?)\s+\d+/i.test(trimmed)) return false;
  if (/^(?:[IVX]+|Paragraph\s+[IVX]+)\s+[A-Z]/.test(trimmed)) return true;
  if (trimmed.length >= 130) return true;
  if (/^(?:paragraph\s+)?[A-F]\s+[A-Z][a-z]{2,}/.test(trimmed) && trimmed.length >= 85) return true;
  return false;
}

function isInstructionLine(text: string, prevInstructionIncomplete: boolean): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    /^(?:you will hear|listen|read\s+(?:the|these)|choose|complete|decide|match|label|write|fill\s+in|answer|there are|each\s+(?:question|statement)|you\s+(?:may|must|cannot)|mark your|for\s+questions?)/i.test(
      t
    )
  ) {
    return true;
  }
  if (
    prevInstructionIncomplete &&
    t.length < 110 &&
    !/^\d{1,3}(?:\s*[.):\-]|\s)/.test(t) &&
    !/^[A-L][.)]\s+/.test(t) &&
    !/^list\s+of\s+headings/i.test(t)
  ) {
    return true;
  }
  return false;
}

function synthesizeRangeOptions(instructions: string): QuestionOption[] {
  const rangeMatch = instructions.match(/\(\s*([A-Z])\s*[-–]\s*([A-Z])\s*\)|\b([A-Z])\s*[-–]\s*([A-Z])\b/);
  if (!rangeMatch) return [];
  const startChar = (rangeMatch[1] || rangeMatch[3]).toUpperCase().charCodeAt(0);
  const endChar = (rangeMatch[2] || rangeMatch[4]).toUpperCase().charCodeAt(0);
  if (endChar <= startChar || endChar - startChar > 12) return [];
  const opts: QuestionOption[] = [];
  for (let code = startChar; code <= endChar; code++) {
    const ch = String.fromCharCode(code);
    opts.push({ id: ch, text: ch });
  }
  return opts;
}

/**
 * Unfolds side-by-side column matching layouts (e.g., Speaker 1..4 on left, Options A..F on right)
 * so Option Bank lines are read cleanly before numbered item lines.
 */
function unfoldTwoColumnBlocks(blocks: ExtractedBlock[]): ExtractedBlock[] {
  const byPage = new Map<number, ExtractedBlock[]>();
  for (const b of blocks) {
    const arr = byPage.get(b.pageNumber) ?? [];
    arr.push(b);
    byPage.set(b.pageNumber, arr);
  }

  const result: ExtractedBlock[] = [];
  for (const [, pageBlocks] of byPage) {
    const optionCellRegex = /^[A-L][.)]\s+\S/;
    const numberedCellRegex = /^\d{1,3}(?:\s*[.):\-]|\s+[A-Z])/;

    let optionColCells: Array<{ x: number; y: number; text: string; block: ExtractedBlock }> = [];
    let numberedColCells: Array<{ x: number; y: number; text: string; block: ExtractedBlock }> = [];
    const prefixBlocks: ExtractedBlock[] = [];
    const suffixBlocks: ExtractedBlock[] = [];
    let enteredCols = false;

    for (const b of pageBlocks) {
      if (b.type === 'image' || b.type === 'table') {
        if (!enteredCols) prefixBlocks.push(b);
        else suffixBlocks.push(b);
        continue;
      }

      const cells =
        b.cells && b.cells.length > 0
          ? b.cells
          : [{ x: b.x ?? 50, text: b.text }];

      const hasOpt = cells.some((c) => optionCellRegex.test(c.text.trim()));
      const hasNum = cells.some((c) => numberedCellRegex.test(c.text.trim()));

      if (hasOpt || (enteredCols && hasNum)) {
        enteredCols = true;
        for (const c of cells) {
          const ct = c.text.trim();
          if (optionCellRegex.test(ct)) {
            optionColCells.push({ x: c.x, y: b.y ?? 0, text: ct, block: b });
          } else if (numberedCellRegex.test(ct)) {
            numberedColCells.push({ x: c.x, y: b.y ?? 0, text: ct, block: b });
          } else {
            suffixBlocks.push({ ...b, text: ct, cells: undefined });
          }
        }
      } else if (!enteredCols) {
        prefixBlocks.push(b);
      } else {
        suffixBlocks.push(b);
      }
    }

    // Only apply column reordering when options and numbered items clearly occupy separate X lanes
    if (optionColCells.length >= 3 && numberedColCells.length >= 2) {
      const avgOptX = optionColCells.reduce((s, c) => s + c.x, 0) / optionColCells.length;
      const avgNumX = numberedColCells.reduce((s, c) => s + c.x, 0) / numberedColCells.length;
      if (Math.abs(avgOptX - avgNumX) >= 65) {
        result.push(...prefixBlocks);
        for (const oc of optionColCells) {
          result.push({
            ...oc.block,
            text: oc.text,
            x: oc.x,
            cells: undefined,
          });
        }
        for (const nc of numberedColCells) {
          result.push({
            ...nc.block,
            text: nc.text,
            x: nc.x,
            cells: undefined,
          });
        }
        result.push(...suffixBlocks);
        continue;
      }
    }

    result.push(...pageBlocks);
  }

  return result;
}

const INLINE_GAP_DETECT_RE =
  /\((\d{1,3})\)\s*(?:_{2,}|…{2,}|\.{3,})|\[(\d{1,3})\]\s*(?:_{2,}|…{2,}|\.{3,})?|\b(\d{1,3})\s*(?:_{3,}|…{2,}|\.{4,})/g;

function normalizeClozeLines(rawLines: string[]): {
  clozeTemplate: string;
  gapNumbers: number[];
  gapSentences: Map<number, string>;
} {
  // First join wrapped fragments (including split `(33)\n………`)
  const mergedLines: string[] = [];
  for (const raw of rawLines) {
    const line = raw.trim();
    if (!line) continue;
    if (mergedLines.length === 0) {
      mergedLines.push(line);
      continue;
    }
    const prev = mergedLines[mergedLines.length - 1];
    const endsSplitGap = /\(\d{1,3}\)\s*$/.test(prev) && /^[…_.]{2,}/.test(line);
    const endsMidSentence =
      !/[.!?…]$/.test(prev) &&
      !/_{2,}$/.test(prev);
    const startsContinuation =
      /^[a-z,.;:?…_]/.test(line) ||
      /^fees\b|^the forms\b|^instead\b/i.test(line);

    if (endsSplitGap || endsMidSentence || startsContinuation) {
      mergedLines[mergedLines.length - 1] = `${prev} ${line}`;
    } else {
      mergedLines.push(line);
    }
  }

  const gapNumbers: number[] = [];
  const gapSeen = new Set<number>();
  const gapSentences = new Map<number, string>();

  const convertedLines = mergedLines.map((para) => {
    const replaced = para
      .replace(INLINE_GAP_DETECT_RE, (_full, g1, g2, g3) => {
        const qNum = Number(g1 || g2 || g3);
        if (qNum > 0 && qNum <= 150) {
          if (!gapSeen.has(qNum)) {
            gapSeen.add(qNum);
            gapNumbers.push(qNum);
          }
          return `{{gap:${qNum}}}`;
        }
        return _full;
      })
      .replace(/(\{\{gap:\d+\}\})\s+([.,;!?])/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();

    // Record sentence context for each gap in this paragraph
    const sentences = replaced.split(/(?<=[.!?])\s+/);
    for (const s of sentences) {
      const m = [...s.matchAll(/\{\{gap:(\d+)\}\}/g)];
      for (const match of m) {
        const num = Number(match[1]);
        if (!gapSentences.has(num)) {
          gapSentences.set(num, s.replace(/\{\{gap:(\d+)\}\}/g, '($1) _______'));
        }
      }
    }

    return replaced;
  });

  return {
    clozeTemplate: convertedLines.join('\n\n'),
    gapNumbers,
    gapSentences,
  };
}

interface RawQuestionDraft {
  number: number;
  prompt: string;
  options: QuestionOption[];
  pageNumber: number;
  assets: AssetRecord[];
  promptInAudio?: boolean;
  cardAssetId?: string | null;
  extractTitle?: string | null;
}

interface RawGroupDraft {
  title: string | null;
  instructionsLines: string[];
  rawClozeLines: string[];
  clozeTitle: string | null;
  questions: RawQuestionDraft[];
  optionBank: QuestionOption[];
  inClozeMode: boolean;
  hasStartedContent: boolean;
}

function createEmptyGroupDraft(title: string | null = null): RawGroupDraft {
  return {
    title,
    instructionsLines: [],
    rawClozeLines: [],
    clozeTitle: null,
    questions: [],
    optionBank: [],
    inClozeMode: false,
    hasStartedContent: false,
  };
}

function splitInlineOptionsFromText(text: string): {
  options: QuestionOption[];
  matched: boolean;
} {
  // Handle single-space or multi-space multi-options on one line:
  // e.g. "A) True B) False C) No Information" OR "A. foo   B. bar   C. baz"
  const multiSpace = text.split(/\s{2,}(?=[A-L][.)]\s+)/);
  if (multiSpace.length > 1) {
    const parsed: QuestionOption[] = [];
    for (const seg of multiSpace) {
      const m = seg.trim().match(/^([A-L])[.)]\s+(.+)$/);
      if (m) parsed.push({ id: m[1].toUpperCase(), text: m[2].trim() });
    }
    if (parsed.length > 1) return { options: parsed, matched: true };
  }

  const singleSpaceMulti = text.split(/\s+(?=[A-L][.)]\s+\S)/);
  if (singleSpaceMulti.length > 1 && /^[A-L][.)]\s+/.test(text)) {
    const parsed: QuestionOption[] = [];
    for (const seg of singleSpaceMulti) {
      const m = seg.trim().match(/^([A-L])[.)]\s+(.+)$/);
      if (m) parsed.push({ id: m[1].toUpperCase(), text: m[2].trim() });
    }
    if (parsed.length > 1) return { options: parsed, matched: true };
  }

  return { options: [], matched: false };
}

function parseSectionParts(
  examId: string,
  sectionId: string,
  sectionType: SectionType,
  blocks: ExtractedBlock[],
  assetLookup: Map<string, AssetRecord>,
  warnings: ConversionWarning[]
): CandidatePart[] {
  if (blocks.length === 0) return [];

  // Split blocks into raw part chunks by PART headings
  interface RawPartChunk {
    title: string;
    blocks: ExtractedBlock[];
  }
  const chunks: RawPartChunk[] = [];
  let currentChunk: RawPartChunk = {
    title: 'Part 1',
    blocks: [],
  };
  let seenExplicitPart = false;

  for (const block of blocks) {
    if (block.type !== 'image') {
      const m = block.text.trim().match(PART_HEADING_RE);
      if (m) {
        if (seenExplicitPart || currentChunk.blocks.length > 0) {
          chunks.push(currentChunk);
        }
        seenExplicitPart = true;
        currentChunk = {
          title: block.text.trim(),
          blocks: [],
        };
        continue;
      }
    }
    currentChunk.blocks.push(block);
  }
  if (currentChunk.blocks.length > 0 || seenExplicitPart) {
    chunks.push(currentChunk);
  }

  const parts: CandidatePart[] = [];

  for (let pIdx = 0; pIdx < chunks.length; pIdx++) {
    const chunk = chunks[pIdx];
    const partId = `${sectionId}_part_${pIdx + 1}`;
    const unfoldedBlocks = unfoldTwoColumnBlocks(chunk.blocks);

    const partInstructionLines: string[] = [];
    const passageLines: string[] = [];
    let passageTitle: string | null = null;
    const partAssets: AssetRecord[] = [];
    const partOptionBank: QuestionOption[] = [];
    const sourcePagesSet = new Set<number>();

    const groups: RawGroupDraft[] = [createEmptyGroupDraft(null)];
    let activeGroup = groups[0];
    let currentQuestion: RawQuestionDraft | null = null;
    let inQuestionRegion = false;
    let inOptionBankRegion = false;
    let inPostQuestionPassage = false;

    // Collect numeric labels & image bounding boxes per page for geometric visual-card pairing (e.g. Page 11)
    const numericLabelsOnPage = new Map<number, Array<{ num: number; x: number; y: number }>>();
    const imageBlocksOnPage = new Map<number, Array<{ asset: AssetRecord; x: number; y: number; w: number; h: number }>>();

    const flushQuestion = () => {
      if (currentQuestion) {
        activeGroup.questions.push(currentQuestion);
        currentQuestion = null;
      }
    };

    const startNewGroup = (title: string | null, firstInstructionLine?: string) => {
      flushQuestion();
      if (
        activeGroup.questions.length > 0 ||
        activeGroup.rawClozeLines.length > 0 ||
        activeGroup.title !== null
      ) {
        activeGroup = createEmptyGroupDraft(title);
        groups.push(activeGroup);
      } else {
        activeGroup.title = title;
      }
      if (firstInstructionLine) {
        activeGroup.instructionsLines.push(firstInstructionLine);
      }
      inQuestionRegion = true;
      inOptionBankRegion = false;
    };

    for (let bIdx = 0; bIdx < unfoldedBlocks.length; bIdx++) {
      const block = unfoldedBlocks[bIdx];
      if (block.pageNumber) {
        sourcePagesSet.add(block.pageNumber);
      }

      if (block.type === 'image' && block.assetTempId) {
        const asset = assetLookup.get(block.assetTempId);
        if (asset) {
          partAssets.push(asset);
          const arr = imageBlocksOnPage.get(block.pageNumber) ?? [];
          arr.push({
            asset,
            x: block.x ?? Number(asset.metadata?.x ?? 0),
            y: block.y ?? Number(asset.metadata?.y ?? 0),
            w: block.width ?? Number(asset.metadata?.renderWidth ?? asset.metadata?.width ?? 140),
            h: block.height ?? Number(asset.metadata?.renderHeight ?? asset.metadata?.height ?? 140),
          });
          imageBlocksOnPage.set(block.pageNumber, arr);
        }
        continue;
      }

      // Handle structured table blocks (e.g. DOCX gap-fill table or matching bank)
      if (block.type === 'table' && block.tableRows) {
        for (const row of block.tableRows) {
          const rowText = row.join(' | ').trim();
          const qInRow = rowText.match(/\b(\d{1,3})\s*(?:_{2,}|\.{3,})|\((\d{1,3})\)\s*_{2,}/);
          const leadingQ = row[0]?.trim().match(/^(\d{1,3})[.)]?\s*(.*)$/);
          if (qInRow) {
            flushQuestion();
            inQuestionRegion = true;
            const qNum = Number(qInRow[1] || qInRow[2]);
            activeGroup.questions.push({
              number: qNum,
              prompt: rowText,
              options: [],
              pageNumber: block.pageNumber,
              assets: [],
            });
          } else if (leadingQ && Number(leadingQ[1]) > 0 && Number(leadingQ[1]) <= 100) {
            flushQuestion();
            inQuestionRegion = true;
            activeGroup.questions.push({
              number: Number(leadingQ[1]),
              prompt: row.join(' — ').trim(),
              options: [],
              pageNumber: block.pageNumber,
              assets: [],
            });
          } else if (/^[A-L][.)]?\s+/.test(row[0]?.trim() || '')) {
            for (const cell of row) {
              const optM = cell.trim().match(/^([A-L])[.):\s]+(.+)$/);
              if (optM) {
                partOptionBank.push({ id: optM[1].toUpperCase(), text: optM[2].trim() });
              }
            }
          } else {
            passageLines.push(rowText);
          }
        }
        continue;
      }

      const text = block.text.trim();
      if (!text) continue;

      // Capture numeric grid labels like "7   11" or "7" before flattening
      if (block.cells && block.cells.every((c) => /^\d{1,3}$/.test(c.text.trim()))) {
        const list = numericLabelsOnPage.get(block.pageNumber) ?? [];
        for (const c of block.cells) {
          const num = Number(c.text.trim());
          if (num > 0 && num <= 150) {
            list.push({ num, x: c.x, y: block.y ?? 0 });
          }
        }
        numericLabelsOnPage.set(block.pageNumber, list);
        continue;
      }
      if (/^\d{1,3}$/.test(text) && (block.x !== undefined && block.y !== undefined)) {
        const num = Number(text);
        if (num > 0 && num <= 150) {
          const list = numericLabelsOnPage.get(block.pageNumber) ?? [];
          list.push({ num, x: block.x, y: block.y });
          numericLabelsOnPage.set(block.pageNumber, list);
          continue;
        }
      }

      // Check for sub-group boundaries: "For questions 21-24..." or "Extract One"
      if (GROUP_RANGE_HEADING_RE.test(text)) {
        startNewGroup(null, text);
        continue;
      }
      if (EXTRACT_HEADING_RE.test(text) && text.length < 40) {
        startNewGroup(text);
        continue;
      }

      // Check for "List of Headings:" or similar option bank banner
      if (/^list\s+of\s+headings\s*:?$/i.test(text)) {
        inOptionBankRegion = true;
        inQuestionRegion = false;
        continue;
      }

      // Ignore "Questions 1-6" banner lines as instruction context
      if (/^questions?\s+\d+\s*[-–to]+\s*\d+/i.test(text)) {
        partInstructionLines.push(text);
        inQuestionRegion = true;
        continue;
      }

      // Part-level instruction accumulation BEFORE questions/passages/cloze begin
      const lastPartInstr = partInstructionLines[partInstructionLines.length - 1] ?? '';
      const partInstrIncomplete = Boolean(lastPartInstr) && !/[.!?]$/.test(lastPartInstr);
      if (
        groups.length === 1 &&
        !inQuestionRegion &&
        !inOptionBankRegion &&
        !activeGroup.inClozeMode &&
        passageLines.length === 0 &&
        activeGroup.questions.length === 0 &&
        !currentQuestion &&
        (partInstructionLines.length === 0 || isInstructionLine(text, partInstrIncomplete)) &&
        !/^(?:\d{1,3}\s*[.):\-]|\d{1,3}\s+[A-Z]|list\s+of\s+headings)/i.test(text) &&
        !block.isBold &&
        !(sectionType === 'reading' && isLikelyPassageParagraph(text, sectionType)) &&
        !/\(\d+\)\s*_{2,}|\b\d+\s*_{3,}/.test(text)
      ) {
        partInstructionLines.push(text);
        continue;
      }

      // Group-level instructions (inside Extract One/Two/Three OR right after "For questions X-Y")
      const lastGrpInstr = activeGroup.instructionsLines[activeGroup.instructionsLines.length - 1] ?? '';
      const grpInstrIncomplete = Boolean(lastGrpInstr) && !/[.!?]$/.test(lastGrpInstr);
      if (
        groups.length > 0 &&
        (groups.length > 1 || activeGroup.title !== null) &&
        activeGroup.questions.length === 0 &&
        activeGroup.rawClozeLines.length === 0 &&
        !currentQuestion &&
        (isInstructionLine(text, grpInstrIncomplete) ||
          (activeGroup.title && /^extract\b/i.test(activeGroup.title) && !/^\d{1,3}(?:\s*[.):\-]|\s)/.test(text) && activeGroup.instructionsLines.length < 3))
      ) {
        activeGroup.instructionsLines.push(text);
        continue;
      }

      // Detect numbered heading/passage transition AFTER matching questions (e.g. Reading Part 3 "Sand Dunes")
      if (
        sectionType === 'reading' &&
        currentQuestion &&
        activeGroup.questions.length >= 2 &&
        currentQuestion.options.length === 0 &&
        partOptionBank.length >= 3 &&
        !/^\d{1,3}\s*[.)]\s+/.test(text) &&
        !/^[A-L]\s*[.)]\s+/.test(text) &&
        (isLikelyPassageParagraph(text, sectionType) ||
          ((Boolean(block.headingLevel) || (block.fontSize !== undefined && block.fontSize >= 14)) &&
            text.length < 60))
      ) {
        flushQuestion();
        inPostQuestionPassage = true;
      }

      if (inPostQuestionPassage) {
        if (!passageTitle && passageLines.length === 0 && text.length < 60 && !/^(?:[IVX]+|Paragraph)\b/.test(text)) {
          passageTitle = text;
        } else {
          passageLines.push(text);
        }
        continue;
      }

      // Distinguish Cloze block title or Reading Passage title (centered/heading/bold short line)
      const isShortTitleCandidate =
        text.length >= 3 &&
        text.length <= 80 &&
        !/[.!?]$/.test(text) &&
        !/^\d{1,3}(?:\s*[.):\-]|\s)/.test(text) &&
        !/^[A-L][.)]\s+/.test(text) &&
        !/^(?:mark your answers|write\s+no\s+more)/i.test(text) &&
        (Boolean(block.isBold) || Boolean(block.headingLevel) || (block.x !== undefined && block.x > 130));

      const partInstrCombined = partInstructionLines.join(' ').toLowerCase();
      const grpInstrCombined = activeGroup.instructionsLines.join(' ').toLowerCase();
      const expectsGapNote =
        /\b(?:fill in (?:the|each) (?:missing|gap)|complete the (?:notes|summary|sentences|text|gaps))\b/i.test(
          `${partInstrCombined} ${grpInstrCombined}`
        );

      if (
        isShortTitleCandidate &&
        expectsGapNote &&
        activeGroup.rawClozeLines.length === 0 &&
        activeGroup.questions.length === 0 &&
        !currentQuestion
      ) {
        activeGroup.clozeTitle = text;
        activeGroup.inClozeMode = true;
        inQuestionRegion = true;
        continue;
      }

      if (
        sectionType === 'reading' &&
        isShortTitleCandidate &&
        !passageTitle &&
        passageLines.length === 0 &&
        activeGroup.questions.length === 0 &&
        !currentQuestion
      ) {
        passageTitle = text;
        continue;
      }

      // If this group already entered inline cloze mode (e.g. BUTTERFLIES, END-OF-YEAR CLASS TRIP, The 'Henry' programme),
      // keep feeding lines (including context sentences without blanks) until group ends or next numbered question starts
      if (activeGroup.inClozeMode) {
        // Guard: if a numbered non-cloze question like "34 According..." starts, fall through out of cloze mode
        const nextIsNormalChoiceQ =
          !/^\d+\.\d/.test(text) &&
          /^\d{1,3}(?:\s*[.):\-]\s+|\s+[A-Z"'‘“(])/.test(text) &&
          !/^\d{1,3}\s*_{2,}/.test(text) &&
          !INLINE_GAP_DETECT_RE.test(text);
        INLINE_GAP_DETECT_RE.lastIndex = 0;
        if (!nextIsNormalChoiceQ) {
          activeGroup.rawClozeLines.push(text);
          continue;
        }
      }

      // Reading passage prose lines (before any questions start, once instructions have finished)
      if (
        sectionType === 'reading' &&
        !currentQuestion &&
        activeGroup.questions.length === 0 &&
        groups.length === 1 &&
        !inOptionBankRegion &&
        !inQuestionRegion &&
        !/^[A-L][.)]\s+/.test(text) &&
        !/^\d{1,3}(?:\s*[.):\-]\s+|\s*_{2,})/.test(text) &&
        (isLikelyPassageParagraph(text, sectionType) ||
          passageLines.length > 0 ||
          (partInstructionLines.length > 0 && !partInstrIncomplete && !isInstructionLine(text, false)))
      ) {
        // Also check if Reading prose has inline gaps (e.g. Reading Part 1 "(1)__________")
        if (INLINE_GAP_DETECT_RE.test(text)) {
          INLINE_GAP_DETECT_RE.lastIndex = 0;
          activeGroup.inClozeMode = true;
          activeGroup.rawClozeLines.push(...passageLines, text);
          passageLines.length = 0;
          inQuestionRegion = true;
          continue;
        }
        INLINE_GAP_DETECT_RE.lastIndex = 0;
        passageLines.push(text);
        continue;
      }

      // Detect inline numbered gap markers on a non-passage prose/note line (or sentence line)
      const inlineMatches = [...text.matchAll(INLINE_GAP_DETECT_RE)];
      INLINE_GAP_DETECT_RE.lastIndex = 0;
      const splitGapLine = /\(\d{1,3}\)\s*$/.test(text);
      if (
        (inlineMatches.length >= 1 || (expectsGapNote && splitGapLine)) &&
        !/^\d{1,3}[.)]\s+/.test(text)
      ) {
        activeGroup.inClozeMode = true;
        inQuestionRegion = true;
        if (passageLines.length > 0 && sectionType === 'reading' && groups.length === 1) {
          activeGroup.rawClozeLines.push(...passageLines);
          passageLines.length = 0;
        }
        activeGroup.rawClozeLines.push(text);
        continue;
      }

      // Detect Option lines: "A. text", "A) text", "(A) text", or multi-option on 1 line ("A) True B) False C) No Information")
      const inlineMultiOpt = splitInlineOptionsFromText(text);
      if (inlineMultiOpt.matched) {
        for (const item of inlineMultiOpt.options) {
          if (currentQuestion) {
            currentQuestion.options.push(item);
          } else {
            partOptionBank.push(item);
          }
        }
        continue;
      }

      const punctuatedOptMatch = text.match(/^(?:\(([A-L])\)|([A-L])[.)])\s+(.+)$/);
      if (punctuatedOptMatch) {
        const optId = (punctuatedOptMatch[1] || punctuatedOptMatch[2]).toUpperCase();
        const optText = punctuatedOptMatch[3].trim();
        if (currentQuestion) {
          currentQuestion.options.push({ id: optId, text: optText });
        } else {
          partOptionBank.push({ id: optId, text: optText });
        }
        continue;
      }

      // Detect unpunctuated Option lines (e.g. "A She soon...", "B It will...", "A correcting...")
      // Only inside an active question whose group/part instructions specify lettered choices!
      const combinedGroupInstr = `${partInstrCombined} ${grpInstrCombined}`;
      const expectsLetterOptions =
        /\b(?:a\s*,\s*b|a\s*,\s*b\s*,\s*c|a\s*,\s*b\s*,\s*c\s*,?\s*or\s*d)\b/i.test(combinedGroupInstr) ||
        sectionType === 'listening';
      if (currentQuestion && expectsLetterOptions) {
        const unpunctOptMatch = text.match(/^([A-H])\s+([A-Za-z0-9"'‘“(].+)$/);
        if (unpunctOptMatch) {
          const optId = unpunctOptMatch[1].toUpperCase();
          // Require sequential progression (A first, then B..H) so we never match random prose starting with "A"
          const expectedNextIdx = currentQuestion.options.length;
          const expectedChar = String.fromCharCode(65 + expectedNextIdx);
          if (optId === expectedChar || optId.charCodeAt(0) <= expectedChar.charCodeAt(0)) {
            currentQuestion.options.push({ id: optId, text: unpunctOptMatch[2].trim() });
            continue;
          }
        }
      }

      // Detect Question lines:
      // 1) Punctuated: "1. What is...", "1. A) My pleasure.", "1) ...", "Q1. ..." (ignore decimal numbers like 6.4%)
      // 2) Bare gap: "9_______ ..."
      // 3) Unpunctuated question number: "19 Arboretum …", "24 What does Peter...", "25 When Chloe..."
      const isDecimalNumber = /^\d+\.\d/.test(text);
      const punctQMatch = !isDecimalNumber ? text.match(/^(?:Q\s*)?(\d{1,3})\s*[.):\-](?:\s+(.*)|$)$/) : null;
      const bareGapQMatch = !isDecimalNumber && !punctQMatch ? text.match(/^(\d{1,3})\s+(_{2,}.*)$/) : null;
      const unpunctQMatch =
        !isDecimalNumber && !punctQMatch && !bareGapQMatch
          ? text.match(/^(\d{1,3})\s+([A-Z"'‘“(].+)$/)
          : null;

      let matchedNum: number | null = null;
      let matchedBody = '';
      if (punctQMatch) {
        matchedNum = Number(punctQMatch[1]);
        matchedBody = punctQMatch[2].trim();
      } else if (bareGapQMatch) {
        matchedNum = Number(bareGapQMatch[1]);
        matchedBody = bareGapQMatch[2].trim();
      } else if (unpunctQMatch) {
        const candidateNum = Number(unpunctQMatch[1]);
        // Guard against matching years like "2009 was..." or mid-prose numbers; CEFR numbers are 1..100
        // and inside a question-expecting part/group (or sequential from prior question)
        if (candidateNum >= 1 && candidateNum <= 100 && !/^(?:years?|metres?|meters?|%|percent|minutes?|hours?|days?)\b/i.test(unpunctQMatch[2])) {
          matchedNum = candidateNum;
          matchedBody = unpunctQMatch[2].trim();
        }
      }

      if (matchedNum !== null && matchedNum > 0 && matchedNum <= 150) {
        flushQuestion();
        inQuestionRegion = true;
        inOptionBankRegion = false;

        // Check if matchedBody immediately starts with Option A (stemless Listening Part 1: "1. A) My pleasure.")
        const immediateOpt = matchedBody.match(/^(?:\(([A-L])\)|([A-L])[.)])\s+(.+)$/);
        if (immediateOpt) {
          currentQuestion = {
            number: matchedNum,
            prompt: '',
            options: [
              {
                id: (immediateOpt[1] || immediateOpt[2]).toUpperCase(),
                text: immediateOpt[3].trim(),
              },
            ],
            pageNumber: block.pageNumber,
            assets: [],
            promptInAudio: sectionType === 'listening',
            extractTitle: activeGroup.title,
          };
        } else {
          // Clean trailing ellipsis dots from map-label / speaker items like "19 Arboretum …"
          const cleanedPrompt = matchedBody.replace(/(?:\s*…+|\.{3,})\s*$/, '').trim();
          currentQuestion = {
            number: matchedNum,
            prompt: cleanedPrompt,
            options: [],
            pageNumber: block.pageNumber,
            assets: [],
            extractTitle: activeGroup.title,
          };
        }
        continue;
      }

      // Continuation of active question (prompt continuation or option continuation)
      if (currentQuestion) {
        if (currentQuestion.options.length > 0) {
          const lastOpt = currentQuestion.options[currentQuestion.options.length - 1];
          lastOpt.text = `${lastOpt.text} ${text}`.trim();
        } else {
          currentQuestion.prompt = currentQuestion.prompt
            ? `${currentQuestion.prompt} ${text}`
            : text;
        }
      } else if (sectionType === 'reading' && passageLines.length > 0) {
        passageLines.push(text);
      } else if (expectsGapNote && activeGroup.rawClozeLines.length > 0) {
        activeGroup.rawClozeLines.push(text);
      } else {
        partInstructionLines.push(text);
      }
    }

    flushQuestion();

    // Perform geometric pairing for numbered visual cards (e.g. Reading Part 2 Page 11)
    for (const [pageNum, labels] of numericLabelsOnPage) {
      const imgs = imageBlocksOnPage.get(pageNum) ?? [];
      if (labels.length >= 2 && imgs.length >= 2) {
        const usedImgs = new Set<string>();
        const paired: Array<{
          num: number;
          asset: AssetRecord;
          pageNumber: number;
        }> = [];

        for (const lbl of labels) {
          let bestIdx = -1;
          let bestScore = Infinity;
          for (let i = 0; i < imgs.length; i++) {
            const img = imgs[i];
            if (usedImgs.has(img.asset.id)) continue;
            // Image card typically sits right beside its top-left label (img.x >= lbl.x - 15)
            // and lbl.y lies near the vertical span of the card [img.y - 25, img.y + img.h + 45]
            const imgTop = img.y + img.h;
            const dx = img.x - lbl.x;
            const dy = Math.abs(lbl.y - imgTop);
            if (dx < -30 || dx > 120) continue;
            if (lbl.y < img.y - 30 || lbl.y > imgTop + 45) continue;
            const score = Math.abs(dx) * 0.5 + dy * 1.5;
            if (score < bestScore) {
              bestScore = score;
              bestIdx = i;
            }
          }
          if (bestIdx !== -1) {
            const matchedAsset = imgs[bestIdx].asset;
            usedImgs.add(matchedAsset.id);
            paired.push({ num: lbl.num, asset: matchedAsset, pageNumber: pageNum });
          }
        }

        if (paired.length >= 2) {
          paired.sort((a, b) => a.num - b.num);
          const existingNums = new Set(groups.flatMap((g) => g.questions.map((q) => q.number)));
          for (const item of paired) {
            if (!existingNums.has(item.num)) {
              item.asset.metadata = {
                ...(item.asset.metadata ?? {}),
                paired_question_number: item.num,
              };
              activeGroup.questions.push({
                number: item.num,
                prompt: `Text ${item.num}`,
                options: [],
                pageNumber: item.pageNumber,
                assets: [item.asset],
                cardAssetId: item.asset.id,
              });
            }
          }
        }
      }
    }

    const partInstructions = partInstructionLines.join(' ').replace(/\s+/g, ' ').trim();

    // Finalize each group inside this part (including inline cloze expansion)
    const finalizedQuestions: CandidateQuestion[] = [];
    const finalizedGroups: CandidateQuestionGroup[] = [];
    let partClozeTitle: string | null = null;
    let partClozeTemplate: string | null = null;

    // Synthesize map label options if part/instructions specify "(A-H)" or similar and no explicit bank exists
    const effectiveOptionBank =
      partOptionBank.length > 0
        ? partOptionBank
        : /\b(?:map|plan|diagram|places)\b/i.test(partInstructions)
        ? synthesizeRangeOptions(partInstructions)
        : [];

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const grp = groups[gIdx];
      const groupId = `${partId}_group_${gIdx + 1}`;
      const groupInstr =
        grp.instructionsLines.join(' ').replace(/\s+/g, ' ').trim() || partInstructions;

      let groupClozeTemplate: string | null = null;
      if (grp.rawClozeLines.length > 0) {
        const cloze = normalizeClozeLines(grp.rawClozeLines);
        groupClozeTemplate = cloze.clozeTemplate;
        if (!partClozeTemplate && groups.length === 1) {
          partClozeTemplate = cloze.clozeTemplate;
          partClozeTitle = grp.clozeTitle;
        }
        // Emit gap_fill questions from cloze gap numbers if not already added
        const existingGroupNums = new Set(grp.questions.map((q) => q.number));
        for (const gapNum of cloze.gapNumbers) {
          if (!existingGroupNums.has(gapNum)) {
            grp.questions.push({
              number: gapNum,
              prompt: cloze.gapSentences.get(gapNum) || `Gap (${gapNum})`,
              options: [],
              pageNumber: chunk.blocks[0]?.pageNumber ?? 1,
              assets: [],
              extractTitle: grp.title,
            });
          }
        }
        // Special case: Reading Part 1 has inline cloze passage — preserve readable passage_content too
        if (sectionType === 'reading' && !passageLines.length && groups.length === 1) {
          passageLines.push(cloze.clozeTemplate.replace(/\{\{gap:(\d+)\}\}/g, '($1) __________'));
        }
      }

      if (grp.questions.length === 0) continue;

      const isTfng =
        /\btrue\s*[,/]\s*false\s*(?:[,/]\s*(?:or\s+)?|\s+or\s+)(?:not\s*given|no\s*information)\b/i.test(
          groupInstr
        );
      const isYnng =
        !isTfng &&
        /\byes\s*[,/]\s*no\s*(?:[,/]\s*(?:or\s+)?|\s+or\s+)(?:not\s*given|no\s*information)\b/i.test(
          groupInstr
        );

      const anyQHasOpts = grp.questions.some((q) => q.options.length > 0);
      const groupOptionBank = grp.optionBank.length > 0 ? grp.optionBank : effectiveOptionBank;
      const detected = detectQuestionType(
        groupInstr,
        anyQHasOpts || isTfng || isYnng,
        partAssets.length > 0,
        grp.questions.map((q) => q.prompt),
        groupOptionBank,
        Boolean(groupClozeTemplate)
      );

      if (detected.type === 'map_labeling') {
        for (const asset of partAssets) {
          asset.asset_type = 'map';
        }
      }

      const groupQuestionIds: string[] = [];
      for (const rq of grp.questions) {
        let options = rq.options;
        if (options.length === 0 && isTfng) {
          const third = /no\s*information/i.test(groupInstr) ? 'NO INFORMATION' : 'NOT GIVEN';
          options = [
            { id: 'TRUE', text: 'TRUE' },
            { id: 'FALSE', text: 'FALSE' },
            { id: third, text: third },
          ];
        } else if (options.length === 0 && isYnng) {
          const third = /no\s*information/i.test(groupInstr) ? 'NO INFORMATION' : 'NOT GIVEN';
          options = [
            { id: 'YES', text: 'YES' },
            { id: 'NO', text: 'NO' },
            { id: third, text: third },
          ];
        }

        const qType: QuestionType =
          rq.options.length > 0 && detected.type !== 'multiple_choice'
            ? 'single_choice'
            : detected.type;

        const metadata: QuestionMetadata = {
          word_limit: detected.wordLimit,
          max_selections: detected.maxSelections,
          matching_options:
            (qType === 'matching' || qType === 'map_labeling') && groupOptionBank.length > 0
              ? groupOptionBank
              : undefined,
          source_page: rq.pageNumber,
          prompt_in_audio: rq.promptInAudio || (sectionType === 'listening' && !rq.prompt && options.length > 0) || undefined,
          card_asset_id: rq.cardAssetId ?? undefined,
          extract_title: rq.extractTitle ?? grp.title ?? undefined,
        };

        const qIdx = finalizedQuestions.length;
        const qId = `${partId}_q_${rq.number}_${qIdx + 1}`;
        groupQuestionIds.push(qId);

        if (!rq.prompt && !metadata.prompt_in_audio) {
          warnings.push({
            id: crypto.randomUUID(),
            code: 'missing_content',
            severity: 'warning',
            section_type: sectionType,
            part_id: partId,
            question_id: qId,
            question_number: rq.number,
            message: `Question ${rq.number} in ${chunk.title} (${sectionType}) has empty prompt text.`,
          });
        }

        finalizedQuestions.push({
          id: qId,
          part_id: partId,
          question_number: rq.number,
          question_type: qType,
          group_id: groupId,
          group_instructions: groupInstr || null,
          content: rq.prompt,
          options,
          assets: rq.assets,
          metadata,
          ordering: qIdx + 1,
        });
      }

      finalizedGroups.push({
        id: groupId,
        title: grp.title,
        instructions: groupInstr,
        question_type: detected.type,
        cloze_title: grp.clozeTitle,
        cloze_template: groupClozeTemplate,
        matching_options:
          (detected.type === 'matching' || detected.type === 'map_labeling') &&
          groupOptionBank.length > 0
            ? groupOptionBank
            : undefined,
        question_ids: groupQuestionIds,
        prompt_in_audio: grp.questions.every((q) => q.promptInAudio) || undefined,
      });
    }

    // Only warn for missing image when INSTRUCTIONS (not reading passage prose) explicitly ask to label a map/diagram
    if (
      /\b(?:map|plan|diagram|picture|figure)\b/i.test(partInstructions) &&
      partAssets.length === 0
    ) {
      warnings.push({
        id: crypto.randomUUID(),
        code: 'missing_image',
        severity: 'warning',
        section_type: sectionType,
        part_id: partId,
        message: `${sectionType.toUpperCase()} ${chunk.title} references a map or diagram, but no embedded image was found in that part.`,
      });
    }

    const passageContent = passageLines.length > 0 ? passageLines.join('\n\n') : null;

    parts.push({
      id: partId,
      section_id: sectionId,
      title: chunk.title,
      instructions: partInstructions,
      passage_title: passageTitle,
      passage_content: passageContent,
      cloze_title: partClozeTitle,
      cloze_template: partClozeTemplate,
      display_mode: 'structured',
      source_pages: [...sourcePagesSet].sort((a, b) => a - b),
      question_groups: finalizedGroups.length > 0 ? finalizedGroups : undefined,
      audio_asset_id: null,
      audio_asset: null,
      assets: partAssets,
      questions: finalizedQuestions,
      ordering: pIdx + 1,
    });
  }

  return parts;
}

export function parseCefrDocument(
  examId: string,
  doc: ExtractedDocument,
  savedAssets: Array<{ tempId: string; record: AssetRecord }>
): PreviewExamination {
  const warnings: ConversionWarning[] = [];
  const assetLookup = new Map<string, AssetRecord>();
  for (const item of savedAssets) {
    assetLookup.set(item.tempId, item.record);
  }

  if (doc.ocrUsed) {
    warnings.push({
      id: crypto.randomUUID(),
      code: doc.ocrStatus === 'failed' ? 'ocr_failed' : 'ocr_used',
      severity: doc.ocrStatus === 'failed' ? 'error' : 'warning',
      message:
        doc.ocrStatus === 'failed'
          ? 'Scanned document detected, but OCR extraction failed to read text.'
          : `Scanned document detected; OCR fallback ran (${doc.ocrStatus ?? 'completed'}). Please review extracted text carefully.`,
    });
  }

  const split = splitDocumentSections(doc);
  const settings: ExamSettings = {
    ...DEFAULT_SETTINGS,
    listening_time_limit_seconds:
      split.hints.listeningTimeLimitSeconds ?? DEFAULT_SETTINGS.listening_time_limit_seconds,
    reading_time_limit_seconds:
      split.hints.readingTimeLimitSeconds ?? DEFAULT_SETTINGS.reading_time_limit_seconds,
    audio_max_plays:
      split.hints.audioMaxPlays !== null ? split.hints.audioMaxPlays : DEFAULT_SETTINGS.audio_max_plays,
  };

  const sections: CandidateSection[] = [];
  const now = new Date().toISOString();

  if (split.listeningBlocks.length > 0) {
    const secId = `${examId}_listening`;
    const parts = parseSectionParts(
      examId,
      secId,
      'listening',
      split.listeningBlocks,
      assetLookup,
      warnings
    );

    const embeddedAudio = savedAssets.find((a) => a.record.asset_type === 'audio');
    if (embeddedAudio && parts.length > 0) {
      parts[0].audio_asset_id = embeddedAudio.record.id;
      parts[0].audio_asset = embeddedAudio.record;
    } else if (parts.length > 0) {
      warnings.push({
        id: crypto.randomUUID(),
        code: 'missing_audio',
        severity: 'warning',
        section_type: 'listening',
        message:
          'Listening section has no audio attached. Upload MP3/WAV/OGG audio in the preview before taking Listening.',
      });
    }

    sections.push({
      id: secId,
      examination_id: examId,
      section_type: 'listening',
      title: 'Listening',
      time_limit_seconds: settings.listening_time_limit_seconds,
      ordering: 1,
      config: {
        audio_max_plays: settings.audio_max_plays,
        allow_audio_seek: settings.allow_audio_seek,
        auto_submit_on_timeout: settings.auto_submit_on_timeout,
      },
      parts,
    });
  }

  if (split.readingBlocks.length > 0) {
    const secId = `${examId}_reading`;
    const parts = parseSectionParts(
      examId,
      secId,
      'reading',
      split.readingBlocks,
      assetLookup,
      warnings
    );
    sections.push({
      id: secId,
      examination_id: examId,
      section_type: 'reading',
      title: 'Reading',
      time_limit_seconds: settings.reading_time_limit_seconds,
      ordering: sections.length + 1,
      config: {
        auto_submit_on_timeout: settings.auto_submit_on_timeout,
      },
      parts,
    });
  }

  // Check for duplicate question numbers per section
  const listeningQs: CandidateQuestion[] = [];
  const readingQs: CandidateQuestion[] = [];
  for (const sec of sections) {
    const seen = new Set<number>();
    for (const part of sec.parts) {
      for (const q of part.questions) {
        if (sec.section_type === 'listening') listeningQs.push(q);
        else readingQs.push(q);
        if (seen.has(q.question_number)) {
          warnings.push({
            id: crypto.randomUUID(),
            code: 'duplicate_question_number',
            severity: 'warning',
            section_type: sec.section_type,
            part_id: part.id,
            question_id: q.id,
            question_number: q.question_number,
            message: `Duplicate question number ${q.question_number} detected in ${sec.title}.`,
          });
        }
        seen.add(q.question_number);
      }
    }
  }

  // Extract Answer Keys
  const keyResult = extractAnswerKeys(
    split.answerKeyBlocks,
    listeningQs.map((q) => q.question_number),
    readingQs.map((q) => q.question_number)
  );
  for (const w of keyResult.warnings) {
    warnings.push({
      id: crypto.randomUUID(),
      code: 'uncertain_answer_key',
      severity: 'warning',
      message: w,
    });
  }

  // Map extracted keys to actual questions
  const answerKeys: AnswerKeyEntry[] = [];
  const matchedKeyIndices = new Set<number>();

  const matchSectionKeys = (secType: SectionType, qs: CandidateQuestion[]) => {
    for (const q of qs) {
      const idx = keyResult.items.findIndex(
        (k, i) =>
          !matchedKeyIndices.has(i) &&
          k.sectionType === secType &&
          k.questionNumber === q.question_number
      );
      if (idx !== -1) {
        matchedKeyIndices.add(idx);
        const item = keyResult.items[idx];
        answerKeys.push({
          id: crypto.randomUUID(),
          examination_id: examId,
          question_id: q.id,
          question_number: q.question_number,
          section_type: secType,
          correct_answer: item.correctAnswer,
          accepted_alternatives: item.acceptedAlternatives,
          scoring_config: {
            case_sensitive: false,
            strip_punctuation: true,
            exact_set_match: true,
            points: 1,
          },
          confidence: item.confidence,
        });
      } else {
        warnings.push({
          id: crypto.randomUUID(),
          code: 'missing_answer_key',
          severity: 'warning',
          section_type: secType,
          question_id: q.id,
          question_number: q.question_number,
          message: `Missing answer key for ${secType} Question ${q.question_number}.`,
        });
        answerKeys.push({
          id: crypto.randomUUID(),
          examination_id: examId,
          question_id: q.id,
          question_number: q.question_number,
          section_type: secType,
          correct_answer: '',
          accepted_alternatives: [],
          scoring_config: {
            case_sensitive: false,
            strip_punctuation: true,
            exact_set_match: true,
            points: 1,
          },
          confidence: 'missing',
        });
      }
    }
  };

  matchSectionKeys('listening', listeningQs);
  matchSectionKeys('reading', readingQs);

  keyResult.items.forEach((k, idx) => {
    if (!matchedKeyIndices.has(idx)) {
      warnings.push({
        id: crypto.randomUUID(),
        code: 'orphan_answer_key',
        severity: 'warning',
        section_type: k.sectionType === 'unknown' ? undefined : k.sectionType,
        question_number: k.questionNumber,
        message: `Extracted answer key for Q${k.questionNumber} (${k.sectionType}) does not match any extracted question.`,
      });
    }
  });

  const totalQuestions = listeningQs.length + readingQs.length;
  const hasCriticalErrors = totalQuestions === 0 || doc.ocrStatus === 'failed';

  return {
    id: examId,
    title: split.title,
    source_format: doc.format as SourceFormat,
    original_filename: doc.originalFilename,
    schema_version: '1.0.0' as typeof SCHEMA_VERSION,
    status: hasCriticalErrors ? 'incomplete' : 'preview',
    ocr_used: doc.ocrUsed,
    ocr_status: doc.ocrStatus,
    settings,
    created_at: now,
    approved_at: null,
    sections,
    warnings,
    assets: savedAssets.map((a) => a.record),
    answer_keys: answerKeys,
  };
}
