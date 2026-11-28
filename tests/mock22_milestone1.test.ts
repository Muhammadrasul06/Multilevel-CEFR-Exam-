import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase } from '../backend/database/db.ts';
import { LocalStorageService } from '../backend/core/storage.ts';
import { ExamRepository } from '../backend/services/examination/exam_repository.ts';
import { DocumentConversionService } from '../backend/services/document_processing/conversion_service.ts';

const REAL_MOCK_22_PDF = path.resolve('public/assets/aistudio/Full_Mock_22_b4900a54.pdf');

describe('Milestone 1: Real CEFR Mock 22 PDF Extraction, Hybrid Metadata, Security Isolation & DB Migration', () => {
  let tmpDir: string;
  let db: ReturnType<typeof createDatabase>;
  let storage: LocalStorageService;
  let repo: ExamRepository;
  let converter: DocumentConversionService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saffron-m1-'));
    storage = new LocalStorageService({ rootDir: tmpDir });
    db = createDatabase(path.join(tmpDir, 'm1.db'));
    repo = new ExamRepository(db, storage);
    converter = new DocumentConversionService(storage, repo);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parses the complete 19-page Full Mock 22 PDF into 70 Listening/Reading questions with all 70 high-confidence keys', async () => {
    const pdfBuf = fs.readFileSync(REAL_MOCK_22_PDF);
    const preview = await converter.convertDocument('Full Mock 22.pdf', pdfBuf);

    expect(preview.title).toBe('CEFR Mock 22');
    expect(preview.source_format).toBe('pdf');
    expect(preview.ocr_used).toBe(false);
    // 1 map on Listening Part 4 + 8 ad cards on Reading Part 2 (cover graphic & translucent drop-shadows excluded)
    expect(preview.assets).toHaveLength(9);
    expect(preview.assets.every((a) => a.mime_type === 'image/png')).toBe(true);

    // Only missing_audio warning should remain
    const nonAudioWarnings = preview.warnings.filter((w) => w.code !== 'missing_audio');
    expect(nonAudioWarnings).toEqual([]);

    const listening = preview.sections.find((s) => s.section_type === 'listening')!;
    const reading = preview.sections.find((s) => s.section_type === 'reading')!;
    expect(listening).toBeDefined();
    expect(reading).toBeDefined();
    expect(listening.time_limit_seconds).toBe(2100);
    expect(listening.config.audio_max_plays).toBe(2);
    expect(reading.time_limit_seconds).toBe(3600);

    // Listening: 6 parts, Q1..Q35
    expect(listening.parts).toHaveLength(6);
    const lQs = listening.parts.flatMap((p) => p.questions);
    expect(lQs.map((q) => q.question_number)).toEqual(Array.from({ length: 35 }, (_, i) => i + 1));

    // Listening Part 1: stemless audio-prompt MCQs
    expect(listening.parts[0].questions).toHaveLength(8);
    expect(listening.parts[0].questions.every((q) => q.metadata.prompt_in_audio === true)).toBe(true);
    expect(listening.parts[0].questions.every((q) => q.options.length === 3)).toBe(true);

    // Listening Part 2: END-OF-YEAR CLASS TRIP inline cloze
    expect(listening.parts[1].cloze_title).toBe('END-OF-YEAR CLASS TRIP');
    expect(listening.parts[1].cloze_template).toContain('{{gap:9}}');
    expect(listening.parts[1].cloze_template).toContain('{{gap:14}}');
    expect(listening.parts[1].questions.map((q) => q.question_number)).toEqual([9, 10, 11, 12, 13, 14]);

    // Listening Part 3: 2-column unfolded Speaker 1..4 matching A..F
    expect(listening.parts[2].questions).toHaveLength(4);
    expect(listening.parts[2].questions.map((q) => q.content)).toEqual([
      'Speaker 1',
      'Speaker 2',
      'Speaker 3',
      'Speaker 4',
    ]);
    expect(listening.parts[2].question_groups?.[0].matching_options?.map((o) => o.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
    ]);

    // Listening Part 4: Map labeling with 1 map asset and A..H options
    expect(listening.parts[3].questions.map((q) => q.question_number)).toEqual([19, 20, 21, 22, 23]);
    expect(listening.parts[3].assets).toHaveLength(1);
    expect(listening.parts[3].assets[0].asset_type).toBe('map');
    expect(listening.parts[3].questions[0].metadata.matching_options?.map((o) => o.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
    ]);

    // Listening Part 5: 3 Extract groups (Extract One, Two, Three)
    expect(listening.parts[4].question_groups?.map((g) => g.title)).toEqual([
      'Extract One',
      'Extract Two',
      'Extract Three',
    ]);
    expect(listening.parts[4].questions).toHaveLength(6);

    // Listening Part 6: BUTTERFLIES inline cloze (including wrapped `(33)\n………`)
    expect(listening.parts[5].cloze_title).toBe('BUTTERFLIES');
    expect(listening.parts[5].cloze_template).toContain('{{gap:30}}');
    expect(listening.parts[5].cloze_template).toContain('higher {{gap:33}} than in the past');
    expect(listening.parts[5].cloze_template).toContain('{{gap:35}}');

    // Reading: 5 parts, Q1..Q35
    expect(reading.parts).toHaveLength(5);
    const rQs = reading.parts.flatMap((p) => p.questions);
    expect(rQs.map((q) => q.question_number)).toEqual(Array.from({ length: 35 }, (_, i) => i + 1));

    // Reading Part 1: Cloze starting from opening sentence without losing opening prose
    expect(reading.parts[0].cloze_template).toMatch(/^Have you ever wondered/);
    expect(reading.parts[0].cloze_template).toContain('{{gap:1}}');
    expect(reading.parts[0].cloze_template).toContain('{{gap:6}}');

    // Reading Part 2: 8 visual ad cards paired 1-to-1 with Q7..Q14 + full A..J 10-option bank
    expect(reading.parts[1].questions).toHaveLength(8);
    expect(reading.parts[1].assets).toHaveLength(8);
    expect(reading.parts[1].questions.every((q) => q.assets.length === 1 && q.metadata.card_asset_id === q.assets[0].id)).toBe(true);
    expect(reading.parts[1].question_groups?.[0].matching_options?.map((o) => o.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
      'I',
      'J',
    ]);

    // Reading Part 3: Sand Dunes passage + Paragraphs I..VI + headings A..H
    expect(reading.parts[2].passage_title).toBe('Sand Dunes');
    expect(reading.parts[2].passage_content?.length).toBeGreaterThan(3500);
    expect(reading.parts[2].questions.map((q) => q.content)).toEqual([
      'Paragraph I',
      'Paragraph II',
      'Paragraph III',
      'Paragraph IV',
      'Paragraph V',
      'Paragraph VI',
    ]);
    expect(reading.parts[2].question_groups?.[0].matching_options?.map((o) => o.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
      'F',
      'G',
      'H',
    ]);

    // Reading Part 4: Chloe Kelling full passage + 2 groups (4-opt MCQ + A/B/C T/F/NI), Cyrillic homoglyph fixed
    expect(reading.parts[3].passage_content).toContain('Chloe Kelling');
    expect(reading.parts[3].question_groups).toHaveLength(2);
    expect(reading.parts[3].question_groups?.[0].question_ids).toHaveLength(4);
    expect(reading.parts[3].question_groups?.[1].question_ids).toHaveLength(5);
    expect(reading.parts[3].questions.find((q) => q.question_number === 23)?.options.map((o) => o.id)).toEqual([
      'A',
      'B',
      'C',
      'D',
    ]);

    // Reading Part 5: Henry program full passage + 2 groups (cloze 30-33 + MCQ 34-35)
    expect(reading.parts[4].passage_title).toBe('Henry program');
    expect(reading.parts[4].passage_content).toContain('6.4%');
    expect(reading.parts[4].question_groups).toHaveLength(2);
    expect(reading.parts[4].question_groups?.[0].question_type).toBe('gap_fill');
    expect(reading.parts[4].question_groups?.[0].cloze_title).toBe("The 'Henry' programme");
    expect(reading.parts[4].question_groups?.[0].cloze_template).toContain('{{gap:33}}');
    expect(reading.parts[4].question_groups?.[1].question_type).toBe('single_choice');
    expect(reading.parts[4].question_groups?.[1].question_ids).toHaveLength(2);

    // Answer keys: all 70 high confidence
    expect(preview.answer_keys).toHaveLength(70);
    expect(preview.answer_keys.every((k) => k.confidence === 'high')).toBe(true);
    const keyMap = new Map(preview.answer_keys.map((k) => [`${k.section_type}:${k.question_number}`, k.correct_answer]));
    expect(keyMap.get('listening:9')).toBe('meteors');
    expect(keyMap.get('listening:23')).toBe('G');
    expect(keyMap.get('reading:4')).toBe('internet');
    expect(keyMap.get('reading:13')).toBe('I');
    expect(keyMap.get('reading:23')).toBe('C');
    expect(keyMap.get('reading:24')).toBe('B');
    expect(keyMap.get('reading:31')).toBe('authoritative');
    expect(keyMap.get('reading:35')).toBe('A');

    // Persistence round-trip + strict candidate isolation
    repo.approveExamination(preview.id);
    const candidateExam = repo.getCandidateExamination(preview.id)!;
    expect(candidateExam.sections[0].parts[1].cloze_title).toBe('END-OF-YEAR CLASS TRIP');
    expect(candidateExam.sections[0].parts[1].display_mode).toBe('structured');
    expect(candidateExam.sections[0].parts[1].source_pages).toEqual([5]);
    expect(candidateExam.sections[1].parts[1].questions[0].metadata.card_asset_id).toBeTruthy();
    expect(candidateExam.sections[1].parts[4].question_groups).toHaveLength(2);

    const serializedCandidate = JSON.stringify(candidateExam);
    expect(serializedCandidate).not.toContain('correct_answer');
    expect(serializedCandidate).not.toContain('answer_keys');
    expect(serializedCandidate).not.toContain('accepted_alternatives');
    expect(serializedCandidate).not.toContain('Full Mock 22.pdf');

    // Start attempt & authoritatively score a mix of real answers
    const attempt = repo.startAttempt(preview.id, 'full_mock');
    expect(JSON.stringify(attempt)).not.toContain('correct_answer');

    const candLQs = candidateExam.sections[0].parts.flatMap((p) => p.questions);
    const candRQs = candidateExam.sections[1].parts.flatMap((p) => p.questions);

    repo.saveResponse(attempt.id, candLQs.find((q) => q.question_number === 1)!.id, 'A', false);
    repo.saveResponse(attempt.id, candLQs.find((q) => q.question_number === 9)!.id, 'METEORS', false);
    repo.saveResponse(attempt.id, candLQs.find((q) => q.question_number === 23)!.id, 'G', false);
    repo.saveResponse(attempt.id, candRQs.find((q) => q.question_number === 4)!.id, 'Internet', false);
    repo.saveResponse(attempt.id, candRQs.find((q) => q.question_number === 13)!.id, 'I', false);
    repo.saveResponse(attempt.id, candRQs.find((q) => q.question_number === 24)!.id, 'B', false);
    repo.saveResponse(attempt.id, candRQs.find((q) => q.question_number === 31)!.id, 'authoritative', false);

    const result = repo.submitAttempt(attempt.id);
    expect(result.listening_score).toBe(3);
    expect(result.reading_score).toBe(4);
    expect(result.overall_raw_score).toBe(7);
    expect(result.overall_total).toBe(70);
  });

  it('migrates legacy v1 databases safely without losing pre-existing examinations and parts', () => {
    const legacyDbPath = path.join(tmpDir, 'legacy_v1.db');
    const rawDb = new DatabaseSync(legacyDbPath);
    rawDb.exec(`
      CREATE TABLE examinations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source_document TEXT NOT NULL,
        source_format TEXT NOT NULL,
        original_filename TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        status TEXT NOT NULL,
        ocr_used INTEGER NOT NULL DEFAULT 0,
        ocr_status TEXT,
        warnings_json TEXT NOT NULL DEFAULT '[]',
        settings_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        approved_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE examination_sections (
        id TEXT PRIMARY KEY,
        examination_id TEXT NOT NULL,
        section_type TEXT NOT NULL,
        title TEXT NOT NULL,
        time_limit_seconds INTEGER NOT NULL,
        ordering INTEGER NOT NULL,
        config_json TEXT NOT NULL
      );
      CREATE TABLE parts (
        id TEXT PRIMARY KEY,
        section_id TEXT NOT NULL,
        title TEXT NOT NULL,
        instructions TEXT NOT NULL,
        passage_title TEXT,
        passage_content TEXT,
        audio_asset_id TEXT,
        ordering INTEGER NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      INSERT INTO examinations VALUES ('ex_old', 'Legacy Exam', '/tmp/old.pdf', 'pdf', 'old.pdf', '1.0.0', 'approved', 0, NULL, '[]', '{"listening_time_limit_seconds":1800,"reading_time_limit_seconds":3600,"section_order":["listening","reading"],"auto_submit_on_timeout":true,"audio_max_plays":null,"allow_audio_seek":true}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO examination_sections VALUES ('sec_old', 'ex_old', 'reading', 'Reading', 3600, 1, '{"auto_submit_on_timeout":true}');
      INSERT INTO parts VALUES ('part_old', 'sec_old', 'Part 1', 'Read.', NULL, 'Legacy text', NULL, 1, '{}');
    `);
    rawDb.close();

    const migratedDb = createDatabase(legacyDbPath);
    try {
      const partCols = migratedDb.prepare('PRAGMA table_info(parts)').all() as Array<{ name: string }>;
      expect(partCols.some((c) => c.name === 'display_mode')).toBe(true);

      const legacyRepo = new ExamRepository(migratedDb, storage);
      const loaded = legacyRepo.getCandidateExamination('ex_old')!;
      expect(loaded).not.toBeNull();
      expect(loaded.title).toBe('Legacy Exam');
      expect(loaded.sections[0].parts[0].display_mode).toBe('structured');
      expect(loaded.sections[0].parts[0].passage_content).toBe('Legacy text');
    } finally {
      migratedDb.close();
    }
  });
});
