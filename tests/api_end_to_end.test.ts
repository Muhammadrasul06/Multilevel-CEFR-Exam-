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
import type { AttemptState, ExamResult, PreviewExamination } from '../shared/types.ts';

function createPngBytes(): Buffer {
  const png = new PNG({ width: 120, height: 80 });
  png.data.fill(200);
  return PNG.sync.write(png);
}

async function createSamplePdfBytes(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const img = await doc.embedPng(createPngBytes());

  const page = doc.addPage([595, 842]);
  let y = 790;
  const line = (text: string, isBold = false, size = 11) => {
    page.drawText(text, { x: 50, y, size, font: isBold ? bold : font, color: rgb(0, 0, 0) });
    y -= size + 7;
  };

  line('CEFR E2E MOCK EXAM', true, 16);
  line('LISTENING', true, 13);
  line('Part 1', true, 12);
  line('Choose the correct letter, A, B, or C.');
  line('1. Where is the seminar held?');
  line('A. Room 101');
  line('B. Main Hall');
  line('C. Library');
  page.drawImage(img, { x: 50, y: y - 85, width: 120, height: 80 });
  y -= 100;

  line('READING', true, 13);
  line('Part 1', true, 12);
  line('Read the passage and complete the gap-fill with ONE WORD.');
  line('Modern botanical gardens preserve endangered plant species while educating visitors');
  line('about climate resilience and sustainable horticulture across every continent.');
  line('1. Botanical gardens help preserve endangered plant _______.');

  line('ANSWER KEY', true, 13);
  line('LISTENING');
  line('1. B');
  line('READING');
  line('1. species');

  return Buffer.from(await doc.save());
}

describe('SAFFRON HTTP API End-to-End & Restart Persistence', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let dbPath: string;
  let db: ReturnType<typeof createDatabase>;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saffron-api-'));
    dbPath = path.join(tmpDir, 'saffron.db');
    const storage = new LocalStorageService({ rootDir: tmpDir });
    db = createDatabase(dbPath);

    const app = express();
    app.use(express.json());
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('uploads PDF, attaches audio, approves, protects keys, persists across DB reopen, and scores modes', async () => {
    const pdfBytes = await createSamplePdfBytes();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }), 'e2e.pdf');

    // 1. Upload & Convert
    const uploadRes = await fetch(`${baseUrl}/api/conversions/upload`, { method: 'POST', body: form });
    expect(uploadRes.status).toBe(201);
    const preview = (await uploadRes.json()) as PreviewExamination;
    expect(preview.warnings.some((w) => w.code === 'missing_audio')).toBe(true);
    expect(preview.assets.length).toBeGreaterThanOrEqual(1);

    // 2. Verify extracted PNG asset is served over HTTP
    const imgAsset = preview.assets.find((a) => a.asset_type !== 'audio')!;
    const assetRes = await fetch(`${baseUrl}${imgAsset.url}`);
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toBe('image/png');

    // 3. Attach MP3 audio and verify missing_audio warning clears
    const audioForm = new FormData();
    audioForm.append(
      'file',
      new Blob([Buffer.from('ID3FAKE_MP3_STREAM')], { type: 'audio/mpeg' }),
      'listening.mp3'
    );
    const audioRes = await fetch(`${baseUrl}/api/conversions/${preview.id}/audio`, {
      method: 'POST',
      body: audioForm,
    });
    expect(audioRes.status).toBe(201);
    const updatedPreview = (await audioRes.json()) as PreviewExamination;
    expect(updatedPreview.warnings.some((w) => w.code === 'missing_audio')).toBe(false);

    // 4. Approve exam
    const approveRes = await fetch(`${baseUrl}/api/conversions/${preview.id}/approve`, {
      method: 'POST',
    });
    expect(approveRes.status).toBe(200);

    // 5. Verify candidate endpoint hides answer keys
    const candRes = await fetch(`${baseUrl}/api/exams/${preview.id}/candidate`);
    expect(candRes.status).toBe(200);
    const candText = await candRes.text();
    expect(candText).not.toContain('correct_answer');
    expect(candText).not.toContain('answer_keys');
    expect(candText).not.toContain('accepted_alternatives');

    // 6. Start Full Mock attempt & save responses
    const startRes = await fetch(`${baseUrl}/api/attempts/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ examination_id: preview.id, mode: 'full_mock' }),
    });
    expect(startRes.status).toBe(201);
    const attempt = (await startRes.json()) as AttemptState;
    expect(JSON.stringify(attempt)).not.toContain('correct_answer');

    const lQ = attempt.examination.sections[0].parts[0].questions[0];
    const rQ = attempt.examination.sections[1].parts[0].questions[0];

    await fetch(`${baseUrl}/api/attempts/${attempt.id}/responses`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: lQ.id, response: 'B', flagged: false }),
    });

    // Switch to reading section
    const switchRes = await fetch(`${baseUrl}/api/attempts/${attempt.id}/switch-section`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section: 'reading' }),
    });
    expect(switchRes.status).toBe(200);

    await fetch(`${baseUrl}/api/attempts/${attempt.id}/responses`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question_id: rQ.id, response: 'species', flagged: true }),
    });

    // 7. Result endpoint must return 404 before submission
    const preResultRes = await fetch(`${baseUrl}/api/attempts/${attempt.id}/result`);
    expect(preResultRes.status).toBe(404);

    // 8. Submit & verify scoring
    const submitRes = await fetch(`${baseUrl}/api/attempts/${attempt.id}/submit`, {
      method: 'POST',
    });
    expect(submitRes.status).toBe(200);
    const result = (await submitRes.json()) as ExamResult;
    expect(result.overall_raw_score).toBe(2);
    expect(result.overall_total).toBe(2);

    // 9. Simulate server restart by opening a new DB connection to the same file
    const reopenedDb = createDatabase(dbPath);
    const persistedExam = reopenedDb
      .prepare('SELECT title, status FROM examinations WHERE id = ?')
      .get(preview.id) as { title: string; status: string };
    expect(persistedExam.status).toBe('approved');
    const persistedResult = reopenedDb
      .prepare('SELECT overall_raw_score FROM results WHERE attempt_id = ?')
      .get(attempt.id) as { overall_raw_score: number };
    expect(persistedResult.overall_raw_score).toBe(2);
    reopenedDb.close();
  });
});
