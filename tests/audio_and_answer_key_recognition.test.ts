import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';
import { createDatabase } from '../backend/database/db.ts';
import { LocalStorageService } from '../backend/core/storage.ts';
import { createApiRouter } from '../backend/api/router.ts';
import type {
  AnswerKeyRecognitionPreview,
  AttemptState,
  ExamResult,
  PreviewExamination,
} from '../shared/types.ts';

function createValidWavBuffer(durationMs = 100): Buffer {
  const sampleRate = 8000;
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 8000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

async function createExamWithoutKeysPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page = doc.addPage([595, 842]);
  let y = 790;
  const line = (text: string, isBold = false, size = 11) => {
    page.drawText(text, { x: 50, y, size, font: isBold ? bold : font, color: rgb(0, 0, 0) });
    y -= size + 7;
  };

  line('CEFR MOCK TEST NO KEYS', true, 16);
  line('LISTENING', true, 13);
  line('Part 1', true, 12);
  line('Choose the correct letter, A, B, or C.');
  line('1. Where does the tour begin?');
  line('A. North Gate');
  line('B. Main Hall');
  line('C. East Wing');
  line('2. What time does it start?');
  line('A. 9:00');
  line('B. 10:00');
  line('C. 11:00');

  line('READING', true, 13);
  line('Part 1', true, 12);
  line('Read the passage and complete with ONE WORD.');
  line('Urban farming improves local food resilience through rooftop gardens and solar');
  line('greenhouses that operate throughout the winter season in northern cities.');
  line('1. Rooftop farms often rely on a solar _______ in winter.');
  line('Part 2', true, 12);
  line('Choose the correct letter, A, B, or C.');
  line('2. Which benefit is mentioned?');
  line('A. Lower transport emissions');
  line('B. Cheaper land prices');
  line('C. Unlimited rainfall');

  return Buffer.from(await doc.save());
}

async function createTwoColumnAnswerKeyPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page = doc.addPage([595, 842]);
  page.drawText('ANSWER KEY', { x: 240, y: 790, size: 15, font: bold, color: rgb(0, 0, 0) });

  page.drawText('LISTENING', { x: 70, y: 745, size: 12, font: bold, color: rgb(0, 0, 0) });
  page.drawText('1. B', { x: 70, y: 720, size: 11, font, color: rgb(0, 0, 0) });
  page.drawText('2. A', { x: 70, y: 700, size: 11, font, color: rgb(0, 0, 0) });

  page.drawText('READING', { x: 330, y: 745, size: 12, font: bold, color: rgb(0, 0, 0) });
  page.drawText('1. greenhouse', { x: 330, y: 720, size: 11, font, color: rgb(0, 0, 0) });
  page.drawText('2. A', { x: 330, y: 700, size: 11, font, color: rgb(0, 0, 0) });

  return Buffer.from(await doc.save());
}

async function createOutOfRangeOptionAnswerKeyPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  page.drawText('LISTENING', { x: 70, y: 750, size: 12, font: bold, color: rgb(0, 0, 0) });
  page.drawText('2. Z', { x: 70, y: 725, size: 11, font, color: rgb(0, 0, 0) });
  return Buffer.from(await doc.save());
}

// Crisp 5x7 pixel bitmap font for generating real readable PNG answer sheets for OCR
const BITMAP_FONT: Record<string, string[]> = {
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
};

function renderTextSheetPng(lines: string[]): Buffer {
  const scale = 5;
  const width = 560;
  const height = 280;
  const png = new PNG({ width, height });
  png.data.fill(255);

  lines.forEach((line, lineIdx) => {
    const startY = 36 + lineIdx * 58;
    for (let chIdx = 0; chIdx < line.length; chIdx++) {
      const ch = line[chIdx].toUpperCase();
      const glyph = BITMAP_FONT[ch] ?? BITMAP_FONT[' '];
      const startX = 36 + chIdx * 34;
      for (let r = 0; r < glyph.length; r++) {
        for (let c = 0; c < glyph[r].length; c++) {
          if (glyph[r][c] !== '1') continue;
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) {
              const px = startX + c * scale + dx;
              const py = startY + r * scale + dy;
              if (px >= 0 && px < width && py >= 0 && py < height) {
                const idx = (py * width + px) * 4;
                png.data[idx] = 0;
                png.data[idx + 1] = 0;
                png.data[idx + 2] = 0;
                png.data[idx + 3] = 255;
              }
            }
          }
        }
      }
    }
  });

  return PNG.sync.write(png);
}

describe('Audio Upload Pipeline & Answer Key Recognition Workflows', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let db: ReturnType<typeof createDatabase>;
  let savedGeminiKey: string | undefined;

  beforeEach(async () => {
    savedGeminiKey = process.env.GEMINI_API_KEY;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saffron-audio-ak-'));
    const dbPath = path.join(tmpDir, 'saffron.db');
    const storage = new LocalStorageService({ rootDir: tmpDir });
    db = createDatabase(dbPath);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api', createApiRouter(db, storage));

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (savedGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = savedGeminiKey;
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function createExam(): Promise<PreviewExamination> {
    const pdfBytes = await createExamWithoutKeysPdf();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), 'mock.pdf');
    const res = await fetch(`${baseUrl}/api/conversions/upload`, { method: 'POST', body: form });
    expect(res.status).toBe(201);
    return (await res.json()) as PreviewExamination;
  }

  it('validates, uploads, replaces, chunks, and streams audio with byte-range support', async () => {
    const exam = await createExam();

    // 1. Reject 0-byte audio file with clear JSON error
    const emptyForm = new FormData();
    emptyForm.append('file', new Blob([Buffer.alloc(0)], { type: 'audio/mpeg' }), 'empty.mp3');
    const emptyRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/audio`, {
      method: 'POST',
      body: emptyForm,
    });
    expect(emptyRes.status).toBe(400);
    const emptyErr = (await emptyRes.json()) as { error: string };
    expect(emptyErr.error.toLowerCase()).toContain('empty');

    // 2. Reject unsupported extension with clear JSON error
    const badForm = new FormData();
    badForm.append('file', new Blob([Buffer.from('not audio')], { type: 'text/plain' }), 'notes.txt');
    const badRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/audio`, {
      method: 'POST',
      body: badForm,
    });
    expect(badRes.status).toBe(400);
    const badErr = (await badRes.json()) as { error: string };
    expect(badErr.error).toContain('Unsupported audio format');

    // 3. Upload extensionless blob with valid audio/wav MIME
    const wavBuf = createValidWavBuffer(120);
    const wavForm = new FormData();
    wavForm.append('file', new Blob([new Uint8Array(wavBuf)], { type: 'audio/wav' }), 'recording');
    const wavRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/audio`, {
      method: 'POST',
      body: wavForm,
    });
    expect(wavRes.status).toBe(201);
    const afterWav = (await wavRes.json()) as PreviewExamination;
    const firstAudioId = afterWav.sections[0].parts[0].audio_asset_id;
    expect(firstAudioId).toBeTruthy();
    expect(afterWav.sections[0].parts[0].audio_asset?.mime_type).toBe('audio/wav');

    // Verify HTTP Range request works (206 Partial Content + Accept-Ranges)
    const rangeRes = await fetch(`${baseUrl}${afterWav.sections[0].parts[0].audio_asset!.url}`, {
      headers: { Range: 'bytes=0-43' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    const headBytes = Buffer.from(await rangeRes.arrayBuffer());
    expect(headBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');

    // 4. Replace full-section audio via chunked upload (2 chunks) and verify part audio_asset_id updates!
    const fullTrack = Buffer.concat([createValidWavBuffer(250), Buffer.from('EXTRA_AUDIO_TAIL')]);
    const mid = Math.floor(fullTrack.length / 2);
    const chunks = [fullTrack.subarray(0, mid), fullTrack.subarray(mid)];

    const initRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/audio/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'full_listening.flac',
        mimeType: 'audio/flac',
        totalBytes: fullTrack.length,
        totalChunks: chunks.length,
      }),
    });
    expect(initRes.status).toBe(201);
    const { uploadId } = (await initRes.json()) as { uploadId: string };

    for (let i = 0; i < chunks.length; i++) {
      const chunkRes = await fetch(
        `${baseUrl}/api/conversions/${exam.id}/audio/chunk/${uploadId}?index=${i}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: new Uint8Array(chunks[i]),
        }
      );
      expect(chunkRes.status).toBe(200);
    }

    const completeRes = await fetch(
      `${baseUrl}/api/conversions/${exam.id}/audio/complete/${uploadId}`,
      { method: 'POST' }
    );
    expect(completeRes.status).toBe(201);
    const afterChunked = (await completeRes.json()) as PreviewExamination;

    const replacedAudio = afterChunked.sections[0].parts[0].audio_asset!;
    expect(replacedAudio.id).not.toBe(firstAudioId);
    expect(replacedAudio.mime_type).toBe('audio/flac');
    expect(replacedAudio.size_bytes).toBe(fullTrack.length);

    // Verify exact byte-for-byte streamed integrity
    const downloadRes = await fetch(`${baseUrl}${replacedAudio.url}`);
    expect(downloadRes.status).toBe(200);
    const downloaded = Buffer.from(await downloadRes.arrayBuffer());
    expect(downloaded.equals(fullTrack)).toBe(true);
  });

  it('recognizes multi-column PDF answer keys, preserves existing manual keys, validates options, and scores attempts', async () => {
    const exam = await createExam();
    const listeningQ1 = exam.sections[0].parts[0].questions[0];

    // Manually enter Listening Q1 = 'C' first
    const patchRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/questions/${listeningQ1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ correct_answer: 'C', accepted_alternatives: [] }),
    });
    expect(patchRes.status).toBe(200);

    // Reject corrupted PDF cleanly
    const corruptForm = new FormData();
    corruptForm.append(
      'file',
      new Blob([Buffer.from('NOT_A_PDF')], { type: 'application/pdf' }),
      'bad.pdf'
    );
    const corruptRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/recognize`, {
      method: 'POST',
      body: corruptForm,
    });
    expect(corruptRes.status).toBe(400);

    // Upload valid 2-column PDF answer key (Listening Q1=B, Q2=A; Reading Q1=greenhouse, Q2=A)
    const keyPdf = await createTwoColumnAnswerKeyPdf();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(keyPdf)], { type: 'application/pdf' }), 'keys.pdf');
    const recRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/recognize`, {
      method: 'POST',
      body: form,
    });
    expect(recRes.status).toBe(200);
    const previewRec = (await recRes.json()) as AnswerKeyRecognitionPreview;
    expect(previewRec.recognition_method).toBe('pdf_text');
    expect(previewRec.items.length).toBe(4);

    // Existing manual key Q1 MUST be preserved by default (selected: false, has_existing_answer: true)
    const lQ1Rec = previewRec.items.find(
      (i) => i.section_type === 'listening' && i.question_number === 1
    )!;
    expect(lQ1Rec.has_existing_answer).toBe(true);
    expect(lQ1Rec.existing_answer).toBe('C');
    expect(lQ1Rec.selected).toBe(false);

    // Unfilled answers are auto-selected for review confirmation
    const toApply = previewRec.items
      .filter((i) => i.selected && i.matched_question_id)
      .map((i) => ({
        question_id: i.matched_question_id!,
        correct_answer: i.correct_answer,
        accepted_alternatives: i.accepted_alternatives,
        confidence: i.confidence,
      }));
    expect(toApply.length).toBe(3);

    const applyRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: toApply }),
    });
    expect(applyRes.status).toBe(200);
    const updatedExam = (await applyRes.json()) as PreviewExamination;

    // Confirm Listening Q1 manual key remained 'C' while Q2 & Reading Q1/Q2 were saved
    const finalKeys = updatedExam.answer_keys;
    expect(finalKeys.find((k) => k.question_id === listeningQ1.id)?.correct_answer).toBe('C');
    expect(
      finalKeys.find((k) => k.section_type === 'reading' && k.question_number === 1)?.correct_answer
    ).toBe('greenhouse');

    // Verify out-of-range option triggers validation_warning and selected: false
    const badOptPdf = await createOutOfRangeOptionAnswerKeyPdf();
    const badOptForm = new FormData();
    badOptForm.append(
      'file',
      new Blob([new Uint8Array(badOptPdf)], { type: 'application/pdf' }),
      'bad_opt.pdf'
    );
    const badOptRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/recognize`, {
      method: 'POST',
      body: badOptForm,
    });
    expect(badOptRes.status).toBe(200);
    const badOptPreview = (await badOptRes.json()) as AnswerKeyRecognitionPreview;
    expect(badOptPreview.items[0].validation_warning).toContain('Expected single option letter');
    expect(badOptPreview.items[0].selected).toBe(false);

    // Approve & verify candidate isolation + authoritative scoring
    const approveRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/approve`, { method: 'POST' });
    expect(approveRes.status).toBe(200);

    const candRes = await fetch(`${baseUrl}/api/exams/${exam.id}/candidate`);
    const candText = await candRes.text();
    expect(candText).not.toContain('correct_answer');
    expect(candText).not.toContain('answer_keys');
    expect(candText).not.toContain('accepted_alternatives');

    const startRes = await fetch(`${baseUrl}/api/attempts/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ examination_id: exam.id, mode: 'full_mock' }),
    });
    const attempt = (await startRes.json()) as AttemptState;
    const lQ1 = attempt.examination.sections[0].parts[0].questions[0];
    const lQ2 = attempt.examination.sections[0].parts[0].questions[1];
    const rQ1 = attempt.examination.sections[1].parts[0].questions[0];
    const rQ2 = attempt.examination.sections[1].parts[1].questions[0];

    for (const [qId, val] of [
      [lQ1.id, 'C'],
      [lQ2.id, 'A'],
      [rQ1.id, 'greenhouse'],
      [rQ2.id, 'A'],
    ] as Array<[string, string]>) {
      await fetch(`${baseUrl}/api/attempts/${attempt.id}/responses`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: qId, response: val, flagged: false }),
      });
    }

    const submitRes = await fetch(`${baseUrl}/api/attempts/${attempt.id}/submit`, { method: 'POST' });
    const result = (await submitRes.json()) as ExamResult;
    expect(result.overall_raw_score).toBe(4);
    expect(result.overall_total).toBe(4);
  });

  it('recognizes partial PNG answer key images using local OCR without external network dependency', async () => {
    delete process.env.GEMINI_API_KEY;
    const exam = await createExam();

    const pngBuf = renderTextSheetPng(['READING', '1. SOLAR', '2. C']);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pngBuf)], { type: 'image/png' }), 'partial_keys.png');

    const recRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/recognize`, {
      method: 'POST',
      body: form,
    });
    expect(recRes.status).toBe(200);
    const rec = (await recRes.json()) as AnswerKeyRecognitionPreview;
    expect(rec.source_type).toBe('image');
    expect(rec.recognition_method).toBe('local_ocr');

    // Should extract Reading entries cleanly without inventing Listening answers
    expect(rec.items.some((i) => i.section_type === 'listening')).toBe(false);
    const r1 = rec.items.find((i) => i.section_type === 'reading' && i.question_number === 1);
    const r2 = rec.items.find((i) => i.section_type === 'reading' && i.question_number === 2);
    expect(r1).toBeTruthy();
    expect(String(r1!.correct_answer).toUpperCase()).toBe('SOLAR');
    expect(r2).toBeTruthy();
    expect(String(r2!.correct_answer).toUpperCase()).toBe('C');
  }, 30000);

  it('recognizes, normalizes, and connects all 70 answers from the real two-column CEFR ANSWER SHEET image', async () => {
    delete process.env.GEMINI_API_KEY;
    const sampleSheetPath = path.resolve(process.cwd(), 'public/assets/aistudio/image_762f868c.png');
    if (!fs.existsSync(sampleSheetPath)) return;

    // Build a 35-Listening + 35-Reading mock exam matching CEFR Multilevel part types without answer keys
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    let page = doc.addPage([595, 842]);
    let y = 800;
    const writeLine = (txt: string, isBold = false) => {
      if (y < 60) {
        page = doc.addPage([595, 842]);
        y = 800;
      }
      page.drawText(txt, { x: 45, y, size: 10, font: isBold ? bold : font, color: rgb(0, 0, 0) });
      y -= 13;
    };

    writeLine('CEFR MOCK 70Q', true);
    writeLine('LISTENING', true);
    writeLine('Part 1', true);
    writeLine('Choose the correct letter, A, B, or C.');
    for (let q = 1; q <= 8; q++) {
      writeLine(`${q}. Listening question ${q}?`);
      writeLine('A. Option A');
      writeLine('B. Option B');
      writeLine('C. Option C');
    }
    writeLine('Part 2', true);
    writeLine('Complete the notes. Write ONE WORD AND/OR A NUMBER.');
    for (let q = 9; q <= 14; q++) writeLine(`${q}. Item detail _______.`);
    writeLine('Part 3', true);
    writeLine('Match each speaker (15-18) with an option (A-F).');
    for (const l of 'ABCDEF') writeLine(`${l}. Choice ${l}`);
    for (let q = 15; q <= 18; q++) writeLine(`${q}. Speaker ${q}`);
    writeLine('Part 4', true);
    writeLine('Label the map. Write the correct letter, A-H.');
    for (const l of 'ABCDEFGH') writeLine(`${l}. Location ${l}`);
    for (let q = 19; q <= 23; q++) writeLine(`${q}. Map spot ${q}`);
    writeLine('Part 5', true);
    writeLine('Choose the correct letter, A, B, or C.');
    for (let q = 24; q <= 29; q++) {
      writeLine(`${q}. Academic prompt ${q}?`);
      writeLine('A. Opt A');
      writeLine('B. Opt B');
      writeLine('C. Opt C');
    }
    writeLine('Part 6', true);
    writeLine('Complete the summary. Write ONE WORD ONLY.');
    for (let q = 30; q <= 35; q++) writeLine(`${q}. Summary gap _______.`);

    writeLine('READING', true);
    writeLine('Part 1', true);
    writeLine('Complete the text with ONE WORD for each gap.');
    writeLine('Modern aviation transformed global travel across cities and continents over time.');
    for (let q = 1; q <= 6; q++) writeLine(`${q}. Passage gap _______.`);
    writeLine('Part 2', true);
    writeLine('Match statements 7-14 to texts A-J.');
    for (const l of 'ABCDEFGHIJ') writeLine(`${l}. Text ${l}`);
    for (let q = 7; q <= 14; q++) writeLine(`${q}. Statement ${q}`);
    writeLine('Part 3', true);
    writeLine('Choose the most suitable heading (A-H) for paragraphs 15-20.');
    for (const l of 'ABCDEFGH') writeLine(`${l}. Heading ${l}`);
    for (let q = 15; q <= 20; q++) writeLine(`${q}. Paragraph ${q}`);
    writeLine('Part 4', true);
    writeLine('Choose the correct letter, A, B, or C.');
    for (let q = 21; q <= 29; q++) {
      writeLine(`${q}. Reading question ${q}?`);
      writeLine('A. Opt A');
      writeLine('B. Opt B');
      writeLine('C. Opt C');
    }
    writeLine('Part 5', true);
    writeLine('Complete the notes (30-33) and choose A, B, or C (34-35).');
    for (let q = 30; q <= 33; q++) writeLine(`${q}. Completion item _______.`);
    for (let q = 34; q <= 35; q++) {
      writeLine(`${q}. Final question ${q}?`);
      writeLine('A. Opt A');
      writeLine('B. Opt B');
      writeLine('C. Opt C');
    }

    const pdfBytes = Buffer.from(await doc.save());
    const uploadForm = new FormData();
    uploadForm.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), 'mock70.pdf');
    const uploadRes = await fetch(`${baseUrl}/api/conversions/upload`, { method: 'POST', body: uploadForm });
    expect(uploadRes.status).toBe(201);
    const exam = (await uploadRes.json()) as PreviewExamination;

    const sheetBuf = fs.readFileSync(sampleSheetPath);
    const sheetForm = new FormData();
    sheetForm.append('file', new Blob([new Uint8Array(sheetBuf)], { type: 'image/png' }), 'answer_sheet.png');
    const recRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/recognize`, {
      method: 'POST',
      body: sheetForm,
    });
    expect(recRes.status).toBe(200);
    const rec = (await recRes.json()) as AnswerKeyRecognitionPreview;

    // Must recognize and match all 70 answers (35 Listening + 35 Reading)
    expect(rec.items.length).toBe(70);
    expect(rec.items.filter((i) => i.section_type === 'listening' && i.matched_question_id).length).toBe(35);
    expect(rec.items.filter((i) => i.section_type === 'reading' && i.matched_question_id).length).toBe(35);

    const byKey = new Map(rec.items.map((i) => [`${i.section_type}:${i.question_number}`, i]));
    expect(byKey.get('listening:9')?.correct_answer).toBe('8.40');
    expect(byKey.get('listening:17')?.correct_answer).toBe('B');
    expect(byKey.get('listening:30')?.correct_answer).toBe('the period');
    expect(byKey.get('listening:30')?.accepted_alternatives).toContain('a period');
    expect(byKey.get('listening:32')?.correct_answer).toBe('arm');
    expect(byKey.get('listening:32')?.accepted_alternatives).toContain('arms');
    expect(byKey.get('listening:35')?.correct_answer).toBe('hairdryer');
    expect(byKey.get('listening:35')?.accepted_alternatives).toEqual(
      expect.arrayContaining(['hair-dryer', 'hair dryer'])
    );
    expect(byKey.get('reading:11')?.correct_answer).toBe('I');
    expect(byKey.get('reading:12')?.correct_answer).toBe('B');
    expect(byKey.get('reading:24')?.correct_answer).toBe('B');
    expect(byKey.get('reading:27')?.correct_answer).toBe('B');
    expect(byKey.get('reading:33')?.correct_answer).toBe('underground');
    expect(byKey.get('reading:35')?.correct_answer).toBe('C');

    // Apply all 70 matched items, approve, and verify alternative spellings score as correct
    const applyRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/answer-keys/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        entries: rec.items.map((i) => ({
          question_id: i.matched_question_id!,
          correct_answer: i.correct_answer,
          accepted_alternatives: i.accepted_alternatives,
          confidence: 'high',
        })),
      }),
    });
    expect(applyRes.status).toBe(200);
    const updatedExam = (await applyRes.json()) as PreviewExamination;
    expect(updatedExam.answer_keys.filter((k) => k.confidence !== 'missing').length).toBe(70);

    const appRes = await fetch(`${baseUrl}/api/conversions/${exam.id}/approve`, { method: 'POST' });
    expect(appRes.status).toBe(200);

    const startRes = await fetch(`${baseUrl}/api/attempts/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ examination_id: exam.id, mode: 'listening' }),
    });
    const attempt = (await startRes.json()) as AttemptState;
    const lQuestions = attempt.examination.sections[0].parts.flatMap((p) => p.questions);
    const qByNum = new Map(lQuestions.map((q) => [q.question_number, q]));

    for (const [qNum, val] of [
      [9, '8.40'],
      [30, 'a period'],
      [32, 'arms'],
      [35, 'hair-dryer'],
    ] as Array<[number, string]>) {
      await fetch(`${baseUrl}/api/attempts/${attempt.id}/responses`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: qByNum.get(qNum)!.id, response: val, flagged: false }),
      });
    }

    const submitRes = await fetch(`${baseUrl}/api/attempts/${attempt.id}/submit`, { method: 'POST' });
    const result = (await submitRes.json()) as ExamResult;
    expect(result.listening_score).toBe(4);
  }, 30000);
});

