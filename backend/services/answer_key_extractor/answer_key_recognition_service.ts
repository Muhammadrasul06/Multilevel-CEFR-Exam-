import crypto from 'node:crypto';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AnswerKeyEntry,
  AnswerKeyRecognitionItem,
  AnswerKeyRecognitionPreview,
  CandidateQuestion,
  PreviewExamination,
  QuestionType,
  SectionType,
} from '../../../shared/types.ts';
import type { ExtractedBlock, ExtractedColumnCell } from '../document_processing/types.ts';
import { extractPdfDocument } from '../pdf_parser/pdf_extractor.ts';
import {
  extractAnswerKeys,
  normalizeSingleAnswer,
  type ParsedAnswerKeyItem,
} from './answer_key_extractor.ts';

export class AnswerKeyRecognitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnswerKeyRecognitionError';
  }
}

const MAX_ANSWER_SHEET_BYTES = 25 * 1024 * 1024;

type DetectedFormat = {
  sourceType: 'pdf' | 'image';
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
};

function detectAndValidateAnswerSheet(
  originalFilename: string,
  declaredMime: string,
  buffer: Buffer
): DetectedFormat {
  if (!buffer || buffer.length === 0) {
    throw new AnswerKeyRecognitionError('Uploaded answer key file is empty (0 bytes).');
  }
  if (buffer.length > MAX_ANSWER_SHEET_BYTES) {
    throw new AnswerKeyRecognitionError('Answer key file exceeds the 25 MB upload limit.');
  }

  const ext = path.extname(originalFilename || '').toLowerCase();
  const normMime = (declaredMime || '').split(';')[0].trim().toLowerCase();

  const isPdfMagic = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isPngMagic =
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;
  const isJpegMagic =
    buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;

  if (ext === '.pdf' || (!ext && normMime === 'application/pdf')) {
    if (!isPdfMagic) {
      throw new AnswerKeyRecognitionError(
        'The uploaded .pdf file is corrupted or does not have a valid PDF signature.'
      );
    }
    return { sourceType: 'pdf', mimeType: 'application/pdf' };
  }

  if (ext === '.png' || (!ext && normMime === 'image/png')) {
    if (!isPngMagic) {
      throw new AnswerKeyRecognitionError(
        'The uploaded .png file does not have a valid PNG image header.'
      );
    }
    return { sourceType: 'image', mimeType: 'image/png' };
  }

  if (ext === '.jpg' || ext === '.jpeg' || (!ext && (normMime === 'image/jpeg' || normMime === 'image/jpg'))) {
    if (!isJpegMagic) {
      throw new AnswerKeyRecognitionError(
        'The uploaded JPEG image does not have a valid JPG/JPEG signature.'
      );
    }
    return { sourceType: 'image', mimeType: 'image/jpeg' };
  }

  throw new AnswerKeyRecognitionError(
    'Unsupported answer sheet format. Please upload a PDF, JPG/JPEG, or PNG file.'
  );
}

function getConfiguredGeminiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return raw;
}

interface QuestionLookupContext {
  listeningQNums: number[];
  readingQNums: number[];
  bySectionAndNumber: Map<string, CandidateQuestion>;
  byNumberAll: Map<number, Array<{ section: SectionType; question: CandidateQuestion }>>;
  keyByQuestionId: Map<string, AnswerKeyEntry>;
}

function buildQuestionLookup(preview: PreviewExamination): QuestionLookupContext {
  const listeningQNums: number[] = [];
  const readingQNums: number[] = [];
  const bySectionAndNumber = new Map<string, CandidateQuestion>();
  const byNumberAll = new Map<number, Array<{ section: SectionType; question: CandidateQuestion }>>();
  const keyByQuestionId = new Map<string, AnswerKeyEntry>();

  for (const k of preview.answer_keys) {
    keyByQuestionId.set(k.question_id, k);
  }

  for (const sec of preview.sections) {
    for (const part of sec.parts) {
      for (const q of part.questions) {
        if (sec.section_type === 'listening') listeningQNums.push(q.question_number);
        if (sec.section_type === 'reading') readingQNums.push(q.question_number);

        const key = `${sec.section_type}:${q.question_number}`;
        if (!bySectionAndNumber.has(key)) {
          bySectionAndNumber.set(key, q);
        }

        const list = byNumberAll.get(q.question_number) ?? [];
        list.push({ section: sec.section_type, question: q });
        byNumberAll.set(q.question_number, list);
      }
    }
  }

  return {
    listeningQNums,
    readingQNums,
    bySectionAndNumber,
    byNumberAll,
    keyByQuestionId,
  };
}

function parseMultipleChoiceTokens(raw: string | string[]): string[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => String(x).trim().toUpperCase()).filter(Boolean);
  }
  const s = raw.trim();
  if (!s) return [];
  if (/[,;&]/.test(s)) {
    return s
      .split(/[,;&]+/)
      .map((x) => x.trim().toUpperCase())
      .filter(Boolean);
  }
  if (/^[A-Za-z]{2,5}$/.test(s)) {
    return s.toUpperCase().split('');
  }
  return s
    .split(/\s+/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
}

function parseWordLimitCount(wordLimit: string | null | undefined): number | null {
  if (!wordLimit) return null;
  const upper = wordLimit.toUpperCase();
  if (/\bONE WORD\b|\b1 WORD\b/.test(upper)) return 1;
  if (/\bTWO WORDS\b|\b2 WORDS\b/.test(upper)) return 2;
  if (/\bTHREE WORDS\b|\b3 WORDS\b/.test(upper)) return 3;
  if (/\bFOUR WORDS\b|\b4 WORDS\b/.test(upper)) return 4;
  return null;
}

function repairOcrChoiceGlyph(
  token: string,
  validIds: Set<string>
): { repaired: string; wasRepaired: boolean } {
  const trimmed = token.trim();
  if (trimmed === '8' && (validIds.size === 0 || validIds.has('B'))) {
    return { repaired: 'B', wasRepaired: true };
  }
  if (
    (trimmed === '1' || trimmed === '|' || trimmed === 'l') &&
    (validIds.size === 0 || validIds.has('I'))
  ) {
    return { repaired: 'I', wasRepaired: true };
  }
  return { repaired: trimmed.toUpperCase(), wasRepaired: false };
}

function validateAgainstQuestion(
  question: CandidateQuestion | null,
  correctAnswer: string | string[],
  confidence: 'high' | 'uncertain',
  recognitionMethod: 'pdf_text' | 'gemini_vision' | 'local_ocr'
): { normalizedAnswer: string | string[]; warning: string | null; effectiveConfidence: 'high' | 'uncertain' } {
  const isEmpty = Array.isArray(correctAnswer)
    ? correctAnswer.every((v) => String(v).trim() === '')
    : String(correctAnswer ?? '').trim() === '';

  if (isEmpty) {
    return {
      normalizedAnswer: question?.question_type === 'multiple_choice' ? [] : '',
      warning: 'No answer text was recognized for this item. Enter manually or leave unchecked.',
      effectiveConfidence: 'uncertain',
    };
  }

  if (!question) {
    return {
      normalizedAnswer: correctAnswer,
      warning: 'No matching question found in this examination for this section & question number.',
      effectiveConfidence: confidence,
    };
  }

  const qType: QuestionType = question.question_type;

  if (qType === 'multiple_choice') {
    const validIds = new Set(question.options.map((o) => o.id.toUpperCase()));
    let repairedAny = false;
    const rawTokens = parseMultipleChoiceTokens(correctAnswer);
    const tokens = rawTokens.map((t) => {
      if (recognitionMethod === 'local_ocr') {
        const res = repairOcrChoiceGlyph(t, validIds);
        if (res.wasRepaired) repairedAny = true;
        return res.repaired;
      }
      return t;
    });
    const invalid = validIds.size > 0 ? tokens.filter((t) => !validIds.has(t)) : [];
    const maxSel = question.metadata?.max_selections;

    if (invalid.length > 0) {
      return {
        normalizedAnswer: tokens,
        warning: `Option "${invalid.join(', ')}" does not match question choices (${[...validIds].join(', ')}).`,
        effectiveConfidence: confidence,
      };
    }
    if (maxSel && tokens.length !== maxSel) {
      return {
        normalizedAnswer: tokens,
        warning: `Question expects ${maxSel} selections, recognized ${tokens.length}.`,
        effectiveConfidence: confidence,
      };
    }
    return {
      normalizedAnswer: tokens,
      warning: repairedAny
        ? 'OCR lookalike character was auto-corrected to an option letter — verify before saving.'
        : null,
      effectiveConfidence: repairedAny ? 'uncertain' : confidence,
    };
  }

  const scalar = (Array.isArray(correctAnswer) ? correctAnswer.join(', ') : String(correctAnswer)).trim();

  if (qType === 'single_choice') {
    const validIds = new Set(question.options.map((o) => o.id.toUpperCase()));
    let upper = scalar.toUpperCase();
    let ocrRepairedNote: string | null = null;

    if (recognitionMethod === 'local_ocr' && !validIds.has(upper)) {
      const rep = repairOcrChoiceGlyph(scalar, validIds);
      if (rep.wasRepaired) {
        upper = rep.repaired;
        ocrRepairedNote = `OCR read "${scalar}" and matched option "${upper}" — verify before saving.`;
      }
    }

    if (validIds.size > 0 && !validIds.has(upper)) {
      return {
        normalizedAnswer: scalar,
        warning: `Expected single option letter (${[...validIds].join(', ')}), got "${scalar}".`,
        effectiveConfidence: confidence,
      };
    }
    return {
      normalizedAnswer: validIds.size > 0 || ocrRepairedNote ? upper : scalar,
      warning:
        ocrRepairedNote ??
        (confidence === 'uncertain' ? 'Uncertain OCR reading — please verify before saving.' : null),
      effectiveConfidence: ocrRepairedNote ? 'uncertain' : confidence,
    };
  }

  if (qType === 'matching' || qType === 'map_labeling') {
    const bank = question.metadata?.matching_options ?? question.options ?? [];
    const validIds = new Set(bank.map((o) => o.id.toUpperCase()));
    let upper = scalar.toUpperCase();
    let ocrRepairedNote: string | null = null;

    if (recognitionMethod === 'local_ocr' && (validIds.size === 0 || !validIds.has(upper))) {
      const rep = repairOcrChoiceGlyph(scalar, validIds);
      if (rep.wasRepaired) {
        upper = rep.repaired;
        ocrRepairedNote = `OCR read "${scalar}" and matched label "${upper}" — verify before saving.`;
      }
    }

    if (validIds.size > 0 && !validIds.has(upper)) {
      return {
        normalizedAnswer: scalar,
        warning: `Expected label from (${[...validIds].join(', ')}), got "${scalar}".`,
        effectiveConfidence: confidence,
      };
    }
    return {
      normalizedAnswer: validIds.size > 0 || ocrRepairedNote ? upper : scalar,
      warning:
        ocrRepairedNote ??
        (confidence === 'uncertain' ? 'Uncertain reading — please verify before saving.' : null),
      effectiveConfidence: ocrRepairedNote ? 'uncertain' : confidence,
    };
  }

  if (qType === 'gap_fill') {
    const maxWords = parseWordLimitCount(question.metadata?.word_limit);
    const wordCount = scalar.split(/\s+/).filter(Boolean).length;
    if (maxWords && wordCount > maxWords) {
      return {
        normalizedAnswer: scalar,
        warning: `Exceeds question word limit (${question.metadata.word_limit}).`,
        effectiveConfidence: confidence,
      };
    }
  }

  return {
    normalizedAnswer: scalar,
    warning: confidence === 'uncertain' ? 'Uncertain reading — please verify before saving.' : null,
    effectiveConfidence: confidence,
  };
}

function mapParsedItemsToPreview(
  parsedItems: ParsedAnswerKeyItem[],
  preview: PreviewExamination,
  recognitionMethod: 'pdf_text' | 'gemini_vision' | 'local_ocr'
): AnswerKeyRecognitionItem[] {
  const ctx = buildQuestionLookup(preview);
  const results: AnswerKeyRecognitionItem[] = [];
  const seenKeys = new Set<string>();

  for (const item of parsedItems) {
    let resolvedSection: SectionType | 'unknown' = item.sectionType;
    let matchedQ: CandidateQuestion | null = null;
    let extraWarning: string | null = null;

    if (resolvedSection === 'listening' || resolvedSection === 'reading') {
      matchedQ = ctx.bySectionAndNumber.get(`${resolvedSection}:${item.questionNumber}`) ?? null;
    } else {
      const candidates = ctx.byNumberAll.get(item.questionNumber) ?? [];
      if (candidates.length === 1) {
        resolvedSection = candidates[0].section;
        matchedQ = candidates[0].question;
      } else if (candidates.length > 1) {
        extraWarning = 'Question number exists in both Listening and Reading; choose section before saving.';
      }
    }

    const dedupeKey = `${resolvedSection}:${item.questionNumber}:${matchedQ?.id ?? 'unmatched'}`;
    if (seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);

    const existingKey = matchedQ ? ctx.keyByQuestionId.get(matchedQ.id) : undefined;
    const hasExistingAnswer = Boolean(
      existingKey &&
        existingKey.confidence !== 'missing' &&
        (Array.isArray(existingKey.correct_answer)
          ? existingKey.correct_answer.some((v) => String(v).trim().length > 0)
          : String(existingKey.correct_answer).trim().length > 0)
    );

    const validated = validateAgainstQuestion(
      matchedQ,
      item.correctAnswer,
      item.confidence,
      recognitionMethod
    );
    const validationWarning = extraWarning ?? validated.warning;

    const hasRecognizedValue = Array.isArray(validated.normalizedAnswer)
      ? validated.normalizedAnswer.length > 0
      : validated.normalizedAnswer.trim().length > 0;

    // Never silently overwrite existing/manual keys, never auto-select uncertain/unmatched/empty items
    const shouldAutoSelect =
      Boolean(matchedQ) &&
      !hasExistingAnswer &&
      hasRecognizedValue &&
      validated.effectiveConfidence === 'high' &&
      !validationWarning;

    results.push({
      id: `rec_${crypto.randomUUID().slice(0, 10)}`,
      section_type: resolvedSection,
      question_number: item.questionNumber,
      correct_answer: validated.normalizedAnswer,
      accepted_alternatives: item.acceptedAlternatives ?? [],
      confidence: validated.effectiveConfidence,
      raw_text: item.rawText,
      matched_question_id: matchedQ?.id ?? null,
      question_type: matchedQ?.question_type ?? null,
      existing_answer: hasExistingAnswer && existingKey ? existingKey.correct_answer : null,
      has_existing_answer: hasExistingAnswer,
      validation_warning: validationWarning,
      selected: shouldAutoSelect,
    });
  }

  return results;
}

async function recognizeWithGemini(
  buffer: Buffer,
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg',
  preview: PreviewExamination
): Promise<{ items: ParsedAnswerKeyItem[]; warnings: string[] }> {
  const apiKey = getConfiguredGeminiKey();
  if (!apiKey) {
    throw new Error('Gemini API key is not configured.');
  }

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const examOverview = preview.sections
    .map((sec) => {
      const nums = sec.parts.flatMap((p) => p.questions.map((q) => q.question_number));
      const min = nums.length ? Math.min(...nums) : 0;
      const max = nums.length ? Math.max(...nums) : 0;
      return `${sec.section_type}: ${nums.length} questions (${min}-${max})`;
    })
    .join('; ');

  const prompt = [
    'Extract CEFR examination answer key entries from this document or image.',
    `The target examination has sections: ${examOverview || 'listening and reading'}.`,
    'Rules:',
    '1. Extract every visible question number and its answer from printed or handwritten text, multi-column ANSWER SHEET layouts (e.g. Listening column with Part 1-6 beside Reading column with Part 1-5), tables, or numbered lists.',
    '2. Preserve Listening vs Reading section assignment whenever column or section headers indicate them; use "unknown" if not labeled. Ignore "Part 1", "Part 2", etc. headers.',
    '3. Keep multiple-choice multi-select answers comma-separated (e.g. "B, E"). Expand slash or parenthetical variants into accepted_alternatives: e.g. "the/a period" -> correct_answer "the period", accepted_alternatives ["a period"]; "arm(s)" -> correct_answer "arm", accepted_alternatives ["arms"]; "hair(-)dryer" -> correct_answer "hairdryer", accepted_alternatives ["hair-dryer", "hair dryer"].',
    '4. Carefully distinguish letters B and I from digits 8 and 1 on option-letter items (while preserving real numeric answers like "8.40").',
    '5. If handwriting or text is smudged, ambiguous, or uncertain, set confidence to "uncertain".',
    '6. If an answer cell is blank or illegible, leave correct_answer empty ("") and confidence "uncertain" — NEVER guess or invent missing answers.',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: buffer.toString('base64'),
          },
        },
        { text: prompt },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          warnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                section_type: {
                  type: Type.STRING,
                  description: '"listening", "reading", or "unknown"',
                },
                question_number: {
                  type: Type.INTEGER,
                },
                correct_answer: {
                  type: Type.STRING,
                },
                accepted_alternatives: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                confidence: {
                  type: Type.STRING,
                  description: '"high" or "uncertain"',
                },
                raw_text: {
                  type: Type.STRING,
                },
              },
              required: ['section_type', 'question_number', 'correct_answer', 'confidence'],
            },
          },
        },
        required: ['items'],
      },
    },
  });

  const jsonStr = (response.text ?? '{}').trim();
  const parsed = JSON.parse(jsonStr) as {
    warnings?: string[];
    items?: Array<{
      section_type?: string;
      question_number?: number;
      correct_answer?: string;
      accepted_alternatives?: string[];
      confidence?: string;
      raw_text?: string;
    }>;
  };

  const normalizedItems: ParsedAnswerKeyItem[] = [];
  for (const row of parsed.items ?? []) {
    const qNum = Number(row.question_number);
    if (!Number.isInteger(qNum) || qNum <= 0 || qNum > 200) continue;

    const sec: SectionType | 'unknown' =
      row.section_type === 'listening' || row.section_type === 'reading'
        ? row.section_type
        : 'unknown';
    const conf: 'high' | 'uncertain' = row.confidence === 'uncertain' ? 'uncertain' : 'high';
    const ans = String(row.correct_answer ?? '').trim();
    const geminiAlts = Array.isArray(row.accepted_alternatives)
      ? row.accepted_alternatives.map((a) => String(a).trim()).filter(Boolean)
      : [];

    let primaryAns = ans;
    const altSet = new Set<string>(geminiAlts);
    if (ans && !/^[A-H](?:\s*[,&]\s*[A-H])+$/i.test(ans)) {
      const expanded = normalizeSingleAnswer(ans);
      if (expanded.primary) {
        primaryAns = expanded.primary;
        for (const a of expanded.alternatives) altSet.add(a);
      }
    }

    normalizedItems.push({
      sectionType: sec,
      questionNumber: qNum,
      correctAnswer: primaryAns,
      acceptedAlternatives: [...altSet].filter((a) => a !== primaryAns),
      confidence: primaryAns ? conf : 'uncertain',
      rawText: String(row.raw_text ?? `${qNum}. ${ans}`).trim(),
    });
  }

  return {
    items: normalizedItems,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
  };
}

interface TesseractWordLike {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

interface TesseractLineLike {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words?: TesseractWordLike[];
}

function buildExtractedBlocksFromOcr(
  rawText: string,
  ocrBlocks: Array<{ paragraphs?: Array<{ lines?: TesseractLineLike[] }> }> | null | undefined
): ExtractedBlock[] {
  const linesWithCoords: Array<{ y: number; x: number; text: string; cells: ExtractedColumnCell[] }> = [];

  if (Array.isArray(ocrBlocks) && ocrBlocks.length > 0) {
    for (const block of ocrBlocks) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          const words = (line.words ?? []).filter((w) => w.text && w.text.trim());
          if (words.length === 0) {
            const cleaned = (line.text || '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
            if (cleaned) {
              linesWithCoords.push({
                y: line.bbox?.y0 ?? linesWithCoords.length * 20,
                x: line.bbox?.x0 ?? 0,
                text: cleaned,
                cells: [{ x: line.bbox?.x0 ?? 0, text: cleaned }],
              });
            }
            continue;
          }

          words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
          const avgHeight =
            words.reduce((sum, w) => sum + Math.max(8, w.bbox.y1 - w.bbox.y0), 0) / words.length;
          const colGapThreshold = Math.max(45, avgHeight * 2.4);

          const cells: ExtractedColumnCell[] = [];
          let curX = words[0].bbox.x0;
          let curText = words[0].text;
          let prevX1 = words[0].bbox.x1;

          for (let i = 1; i < words.length; i++) {
            const w = words[i];
            const gap = w.bbox.x0 - prevX1;
            if (gap > colGapThreshold) {
              if (curText.trim()) cells.push({ x: curX, text: curText.replace(/\|/g, ' ').trim() });
              curX = w.bbox.x0;
              curText = w.text;
            } else {
              curText += ' ' + w.text;
            }
            prevX1 = Math.max(prevX1, w.bbox.x1);
          }
          if (curText.trim()) {
            cells.push({ x: curX, text: curText.replace(/\|/g, ' ').trim() });
          }

          const fullLine = cells.map((c) => c.text).join('   ').trim();
          if (fullLine) {
            linesWithCoords.push({
              y: line.bbox?.y0 ?? linesWithCoords.length * 20,
              x: cells[0]?.x ?? 0,
              text: fullLine,
              cells,
            });
          }
        }
      }
    }
  }

  // Merge separate OCR blocks that lie on the same horizontal row so 2-column OCR blocks align cleanly
  if (linesWithCoords.length > 0) {
    linesWithCoords.sort((a, b) => a.y - b.y || a.x - b.x);
    const mergedRows: Array<{ y: number; cells: ExtractedColumnCell[] }> = [];
    for (const row of linesWithCoords) {
      const last = mergedRows[mergedRows.length - 1];
      if (last && Math.abs(last.y - row.y) <= 14) {
        last.cells.push(...row.cells);
      } else {
        mergedRows.push({ y: row.y, cells: [...row.cells] });
      }
    }

    return mergedRows.map((r) => {
      r.cells.sort((a, b) => a.x - b.x);
      return {
        type: 'paragraph',
        pageNumber: 1,
        text: r.cells.map((c) => c.text).join('   '),
        x: r.cells[0]?.x ?? 0,
        y: r.y,
        cells: r.cells.length >= 2 ? r.cells : undefined,
      };
    });
  }

  // Fallback to plain line-by-line blocks if OCR block layout was unavailable
  return rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((line, idx) => ({
      type: 'paragraph',
      pageNumber: 1,
      text: line,
      x: 0,
      y: idx * 20,
    }));
}

async function runLocalImageOcr(
  buffer: Buffer,
  listeningQNums: number[],
  readingQNums: number[]
): Promise<{ items: ParsedAnswerKeyItem[]; warnings: string[] }> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const result = await worker.recognize(buffer, {}, { blocks: true });
    const rawText = result.data.text || '';
    const blocks = buildExtractedBlocksFromOcr(
      rawText,
      (result.data.blocks as unknown as Array<{ paragraphs?: Array<{ lines?: TesseractLineLike[] }> }>) ?? null
    );
    const extracted = extractAnswerKeys(blocks, listeningQNums, readingQNums);
    return {
      items: extracted.items,
      warnings: extracted.warnings,
    };
  } finally {
    await worker.terminate();
  }
}

export async function recognizeAnswerKeysFromDocument(
  preview: PreviewExamination,
  originalFilename: string,
  declaredMime: string,
  buffer: Buffer
): Promise<AnswerKeyRecognitionPreview> {
  const detected = detectAndValidateAnswerSheet(originalFilename, declaredMime, buffer);
  const ctx = buildQuestionLookup(preview);
  const warnings: string[] = [];

  if (detected.sourceType === 'pdf') {
    const doc = await extractPdfDocument(buffer, originalFilename);
    const extracted = extractAnswerKeys(doc.blocks, ctx.listeningQNums, ctx.readingQNums);
    warnings.push(...extracted.warnings);

    if (extracted.items.length > 0) {
      const method = doc.ocrUsed ? 'local_ocr' : 'pdf_text';
      return {
        items: mapParsedItemsToPreview(extracted.items, preview, method),
        warnings,
        source_type: 'pdf',
        recognition_method: method,
      };
    }

    if (getConfiguredGeminiKey()) {
      try {
        const vision = await recognizeWithGemini(buffer, 'application/pdf', preview);
        warnings.push(...vision.warnings);
        return {
          items: mapParsedItemsToPreview(vision.items, preview, 'gemini_vision'),
          warnings,
          source_type: 'pdf',
          recognition_method: 'gemini_vision',
        };
      } catch (err) {
        warnings.push(
          `Vision recognition fallback failed: ${err instanceof Error ? err.message : 'Unexpected error'}`
        );
      }
    }

    if (extracted.items.length === 0) {
      warnings.push(
        'No structured answer pairs were recognized in this PDF. Ensure answers follow formats like "1. A" or table columns.'
      );
    }

    return {
      items: [],
      warnings,
      source_type: 'pdf',
      recognition_method: doc.ocrUsed ? 'local_ocr' : 'pdf_text',
    };
  }

  // Image branch (.png, .jpg, .jpeg)
  if (getConfiguredGeminiKey()) {
    try {
      const vision = await recognizeWithGemini(buffer, detected.mimeType, preview);
      warnings.push(...vision.warnings);
      return {
        items: mapParsedItemsToPreview(vision.items, preview, 'gemini_vision'),
        warnings,
        source_type: 'image',
        recognition_method: 'gemini_vision',
      };
    } catch (err) {
      warnings.push(
        `AI vision recognition was unavailable (${err instanceof Error ? err.message : 'request error'}). Local OCR ran instead.`
      );
    }
  }

  const localOcr = await runLocalImageOcr(buffer, ctx.listeningQNums, ctx.readingQNums);
  warnings.push(...localOcr.warnings);
  if (localOcr.items.length === 0) {
    warnings.push(
      'No answer entries could be read clearly from the image. Try a sharper scan or enter answers manually.'
    );
  }

  return {
    items: mapParsedItemsToPreview(localOcr.items, preview, 'local_ocr'),
    warnings,
    source_type: 'image',
    recognition_method: 'local_ocr',
  };
}
