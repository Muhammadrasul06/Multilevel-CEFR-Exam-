import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { withTransaction } from '../../database/db.ts';
import type { LocalStorageService } from '../../core/storage.ts';
import type {
  AnswerKeyBatchUpdateItem,
  AnswerKeyEntry,
  AssetRecord,
  AttemptHistoryItem,
  AttemptState,
  CandidateExamination,
  CandidatePart,
  CandidateQuestion,
  CandidateQuestionGroup,
  CandidateResponsePayload,
  CandidateSection,
  ConversionWarning,
  ExamLibrarySummary,
  ExamMode,
  ExamResult,
  ExamSettings,
  ExamStatus,
  PartDisplayMode,
  PreviewExamination,
  QuestionOption,
  QuestionType,
  SectionType,
  SourceFormat,
} from '../../../shared/types.ts';
import { scoreExaminationAttempt } from '../scoring/scoring_service.ts';

interface ExamRow {
  id: string;
  title: string;
  source_document: string;
  source_format: SourceFormat;
  original_filename: string;
  schema_version: string;
  status: ExamStatus;
  ocr_used: number;
  ocr_status: string | null;
  warnings_json: string;
  settings_json: string;
  created_at: string;
  approved_at: string | null;
  updated_at: string;
}

interface SectionRow {
  id: string;
  examination_id: string;
  section_type: SectionType;
  title: string;
  time_limit_seconds: number;
  ordering: number;
  config_json: string;
}

interface PartRow {
  id: string;
  section_id: string;
  title: string;
  instructions: string;
  passage_title: string | null;
  passage_content: string | null;
  audio_asset_id: string | null;
  ordering: number;
  display_mode?: PartDisplayMode;
  metadata_json: string;
}

interface QuestionRow {
  id: string;
  part_id: string;
  question_number: number;
  question_type: QuestionType;
  group_id: string | null;
  group_instructions: string | null;
  content: string;
  options_json: string;
  assets_json: string;
  metadata_json: string;
  ordering: number;
}

interface AssetRow {
  id: string;
  examination_id: string;
  asset_type: 'image' | 'map' | 'diagram' | 'audio';
  storage_location: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  page_number: number | null;
  metadata_json: string;
  created_at: string;
}

interface AnswerKeyRow {
  id: string;
  examination_id: string;
  question_id: string;
  question_number: number;
  section_type: SectionType;
  correct_answer_json: string;
  accepted_alternatives_json: string;
  scoring_config_json: string;
  confidence: 'high' | 'uncertain' | 'missing';
}

interface AttemptRow {
  id: string;
  examination_id: string;
  mode: ExamMode;
  status: 'in_progress' | 'submitted' | 'expired';
  current_section: SectionType;
  started_at: string;
  section_started_at: string;
  submitted_at: string | null;
  time_limit_seconds: number;
  section_time_limits_json: string;
  section_elapsed_json: string;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class ExamRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly storage: LocalStorageService
  ) {}

  saveConvertedExamination(
    exam: PreviewExamination,
    sourceDocumentLocation: string,
    assetsToSave: Array<{ record: AssetRecord }>
  ): void {
    withTransaction(this.db, () => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO examinations (
            id, title, source_document, source_format, original_filename,
            schema_version, status, ocr_used, ocr_status, warnings_json,
            settings_json, created_at, approved_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          exam.id,
          exam.title,
          sourceDocumentLocation,
          exam.source_format,
          exam.original_filename,
          exam.schema_version,
          exam.status,
          exam.ocr_used ? 1 : 0,
          exam.ocr_status,
          JSON.stringify(exam.warnings),
          JSON.stringify(exam.settings),
          exam.created_at,
          exam.approved_at,
          now
        );

      for (const { record } of assetsToSave) {
        this.db
          .prepare(
            `INSERT INTO assets (
              id, examination_id, asset_type, storage_location, original_filename,
              mime_type, size_bytes, page_number, metadata_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            record.id,
            exam.id,
            record.asset_type,
            record.storage_location,
            record.original_filename,
            record.mime_type,
            record.size_bytes,
            record.page_number ?? null,
            JSON.stringify(record.metadata ?? {}),
            now
          );
      }

      for (const sec of exam.sections) {
        this.db
          .prepare(
            `INSERT INTO examination_sections (
              id, examination_id, section_type, title, time_limit_seconds, ordering, config_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            sec.id,
            exam.id,
            sec.section_type,
            sec.title,
            sec.time_limit_seconds,
            sec.ordering,
            JSON.stringify(sec.config)
          );

        for (const part of sec.parts) {
          this.db
            .prepare(
              `INSERT INTO parts (
                id, section_id, title, instructions, passage_title, passage_content,
                audio_asset_id, ordering, display_mode, metadata_json
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              part.id,
              sec.id,
              part.title,
              part.instructions,
              part.passage_title ?? null,
              part.passage_content ?? null,
              part.audio_asset_id ?? null,
              part.ordering,
              part.display_mode ?? 'structured',
              JSON.stringify({
                asset_ids: part.assets.map((a) => a.id),
                source_pages: part.source_pages ?? undefined,
                cloze_title: part.cloze_title ?? undefined,
                cloze_template: part.cloze_template ?? undefined,
                question_groups: part.question_groups ?? undefined,
              })
            );

          for (const q of part.questions) {
            this.db
              .prepare(
                `INSERT INTO questions (
                  id, part_id, question_number, question_type, group_id, group_instructions,
                  content, options_json, assets_json, metadata_json, ordering
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .run(
                q.id,
                part.id,
                q.question_number,
                q.question_type,
                q.group_id ?? null,
                q.group_instructions ?? null,
                q.content,
                JSON.stringify(q.options),
                JSON.stringify(q.assets.map((a) => a.id)),
                JSON.stringify(q.metadata),
                q.ordering
              );
          }
        }
      }

      for (const key of exam.answer_keys) {
        this.db
          .prepare(
            `INSERT INTO answer_keys (
              id, examination_id, question_id, question_number, section_type,
              correct_answer_json, accepted_alternatives_json, scoring_config_json, confidence
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            key.id,
            exam.id,
            key.question_id,
            key.question_number,
            key.section_type,
            JSON.stringify(key.correct_answer),
            JSON.stringify(key.accepted_alternatives),
            JSON.stringify(key.scoring_config),
            key.confidence
          );
      }
    });
  }

  private getAssetsMap(examId: string): { all: AssetRecord[]; byId: Map<string, AssetRecord> } {
    const rows = this.db
      .prepare('SELECT * FROM assets WHERE examination_id = ? ORDER BY page_number ASC, created_at ASC')
      .all(examId) as unknown as AssetRow[];

    const byId = new Map<string, AssetRecord>();
    const all: AssetRecord[] = rows.map((r) => {
      const rec: AssetRecord = {
        id: r.id,
        examination_id: r.examination_id,
        asset_type: r.asset_type,
        storage_location: r.storage_location,
        original_filename: r.original_filename,
        mime_type: r.mime_type,
        size_bytes: r.size_bytes,
        page_number: r.page_number,
        url: `/api/assets/${r.id}`,
        metadata: safeJsonParse(r.metadata_json, {}),
      };
      byId.set(rec.id, rec);
      return rec;
    });
    return { all, byId };
  }

  getAssetById(assetId: string): AssetRecord | null {
    const row = this.db.prepare('SELECT * FROM assets WHERE id = ?').get(assetId) as unknown as AssetRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      examination_id: row.examination_id,
      asset_type: row.asset_type,
      storage_location: row.storage_location,
      original_filename: row.original_filename,
      mime_type: row.mime_type,
      size_bytes: row.size_bytes,
      page_number: row.page_number,
      url: `/api/assets/${row.id}`,
      metadata: safeJsonParse(row.metadata_json, {}),
    };
  }

  addAsset(examId: string, record: AssetRecord): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO assets (
          id, examination_id, asset_type, storage_location, original_filename,
          mime_type, size_bytes, page_number, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        examId,
        record.asset_type,
        record.storage_location,
        record.original_filename,
        record.mime_type,
        record.size_bytes,
        record.page_number ?? null,
        JSON.stringify(record.metadata ?? {}),
        now
      );
  }

  /**
   * Builds candidate-facing examination tree WITHOUT answer keys.
   */
  getCandidateExamination(
    examId: string,
    filterSections?: SectionType[],
    requireApproved = true
  ): CandidateExamination | null {
    const examRow = this.db
      .prepare('SELECT * FROM examinations WHERE id = ?')
      .get(examId) as unknown as ExamRow | undefined;
    if (!examRow) return null;
    if (requireApproved && examRow.status !== 'approved') return null;

    const { byId: assetById } = this.getAssetsMap(examId);
    const secRows = this.db
      .prepare('SELECT * FROM examination_sections WHERE examination_id = ? ORDER BY ordering ASC')
      .all(examId) as unknown as SectionRow[];

    const sections: CandidateSection[] = [];
    for (const secRow of secRows) {
      if (filterSections && !filterSections.includes(secRow.section_type)) continue;

      const partRows = this.db
        .prepare('SELECT * FROM parts WHERE section_id = ? ORDER BY ordering ASC')
        .all(secRow.id) as unknown as PartRow[];

      const parts: CandidatePart[] = [];
      for (const partRow of partRows) {
        const partMeta = safeJsonParse<{
          asset_ids?: string[];
          source_pages?: number[];
          cloze_title?: string | null;
          cloze_template?: string | null;
          question_groups?: CandidateQuestionGroup[];
        }>(partRow.metadata_json, {});
        const partAssets = (partMeta.asset_ids ?? [])
          .map((id) => assetById.get(id))
          .filter((a): a is AssetRecord => Boolean(a));

        const qRows = this.db
          .prepare('SELECT * FROM questions WHERE part_id = ? ORDER BY ordering ASC, question_number ASC')
          .all(partRow.id) as unknown as QuestionRow[];

        const questions: CandidateQuestion[] = qRows.map((qr) => {
          const qAssetIds = safeJsonParse<string[]>(qr.assets_json, []);
          const qAssets = qAssetIds
            .map((id) => assetById.get(id))
            .filter((a): a is AssetRecord => Boolean(a));

          return {
            id: qr.id,
            part_id: qr.part_id,
            question_number: qr.question_number,
            question_type: qr.question_type,
            group_id: qr.group_id,
            group_instructions: qr.group_instructions,
            content: qr.content,
            options: safeJsonParse<QuestionOption[]>(qr.options_json, []),
            assets: qAssets,
            metadata: safeJsonParse(qr.metadata_json, {}),
            ordering: qr.ordering,
          };
        });

        parts.push({
          id: partRow.id,
          section_id: partRow.section_id,
          title: partRow.title,
          instructions: partRow.instructions,
          passage_title: partRow.passage_title,
          passage_content: partRow.passage_content,
          cloze_title: partMeta.cloze_title ?? null,
          cloze_template: partMeta.cloze_template ?? null,
          display_mode: partRow.display_mode ?? 'structured',
          source_pages: partMeta.source_pages,
          question_groups: partMeta.question_groups,
          audio_asset_id: partRow.audio_asset_id,
          audio_asset: partRow.audio_asset_id ? assetById.get(partRow.audio_asset_id) ?? null : null,
          assets: partAssets,
          questions,
          ordering: partRow.ordering,
        });
      }

      sections.push({
        id: secRow.id,
        examination_id: secRow.examination_id,
        section_type: secRow.section_type,
        title: secRow.title,
        time_limit_seconds: secRow.time_limit_seconds,
        ordering: secRow.ordering,
        config: safeJsonParse(secRow.config_json, {}),
        parts,
      });
    }

    return {
      id: examRow.id,
      title: examRow.title,
      source_format: examRow.source_format,
      original_filename: examRow.original_filename,
      schema_version: examRow.schema_version,
      status: examRow.status,
      settings: safeJsonParse<ExamSettings>(examRow.settings_json, {
        listening_time_limit_seconds: 35 * 60,
        reading_time_limit_seconds: 60 * 60,
        section_order: ['listening', 'reading'],
        auto_submit_on_timeout: true,
        audio_max_plays: null,
        allow_audio_seek: true,
      }),
      created_at: examRow.created_at,
      approved_at: examRow.approved_at,
      sections,
    };
  }

  /**
   * Returns full preview examination INCLUDING private answer keys and warnings.
   * Must ONLY be called on conversion-preview / authoring endpoints, NEVER on candidate endpoints!
   */
  getPreviewExamination(examId: string): PreviewExamination | null {
    const candidate = this.getCandidateExamination(examId, undefined, false);
    if (!candidate) return null;

    const examRow = this.db
      .prepare('SELECT ocr_used, ocr_status, warnings_json FROM examinations WHERE id = ?')
      .get(examId) as unknown as { ocr_used: number; ocr_status: string | null; warnings_json: string };

    const { all: assets } = this.getAssetsMap(examId);
    const keyRows = this.db
      .prepare('SELECT * FROM answer_keys WHERE examination_id = ? ORDER BY section_type ASC, question_number ASC')
      .all(examId) as unknown as AnswerKeyRow[];

    const answerKeys: AnswerKeyEntry[] = keyRows.map((kr) => ({
      id: kr.id,
      examination_id: kr.examination_id,
      question_id: kr.question_id,
      question_number: kr.question_number,
      section_type: kr.section_type,
      correct_answer: safeJsonParse<string | string[]>(kr.correct_answer_json, ''),
      accepted_alternatives: safeJsonParse<string[]>(kr.accepted_alternatives_json, []),
      scoring_config: safeJsonParse(kr.scoring_config_json, {}),
      confidence: kr.confidence,
    }));

    return {
      ...candidate,
      ocr_used: Boolean(examRow.ocr_used),
      ocr_status: examRow.ocr_status,
      warnings: safeJsonParse<ConversionWarning[]>(examRow.warnings_json, []),
      assets,
      answer_keys: answerKeys,
    };
  }

  private summarizeExaminations(statusFilter: 'approved' | 'pending'): ExamLibrarySummary[] {
    const sql =
      statusFilter === 'approved'
        ? `SELECT * FROM examinations WHERE status = 'approved' ORDER BY approved_at DESC, created_at DESC`
        : `SELECT * FROM examinations WHERE status != 'approved' ORDER BY created_at DESC`;

    const rows = this.db.prepare(sql).all() as unknown as ExamRow[];

    return rows.map((row) => {
      const secRows = this.db
        .prepare('SELECT id, section_type FROM examination_sections WHERE examination_id = ? ORDER BY ordering ASC')
        .all(row.id) as unknown as Array<{ id: string; section_type: SectionType }>;

      let listeningCount = 0;
      let readingCount = 0;
      let hasAudio = false;

      for (const sec of secRows) {
        const countRow = this.db
          .prepare(
            `SELECT COUNT(q.id) as cnt
             FROM questions q
             JOIN parts p ON q.part_id = p.id
             WHERE p.section_id = ?`
          )
          .get(sec.id) as unknown as { cnt: number };

        if (sec.section_type === 'listening') {
          listeningCount = countRow.cnt;
          const audioRow = this.db
            .prepare(
              `SELECT COUNT(id) as cnt FROM parts WHERE section_id = ? AND audio_asset_id IS NOT NULL`
            )
            .get(sec.id) as unknown as { cnt: number };
          hasAudio = audioRow.cnt > 0;
        } else {
          readingCount = countRow.cnt;
        }
      }

      const warnings = safeJsonParse<ConversionWarning[]>(row.warnings_json, []);

      return {
        id: row.id,
        title: row.title,
        source_format: row.source_format,
        original_filename: row.original_filename,
        status: row.status,
        ocr_used: Boolean(row.ocr_used),
        sections: secRows.map((s) => s.section_type),
        listening_question_count: listeningCount,
        reading_question_count: readingCount,
        total_question_count: listeningCount + readingCount,
        has_listening_audio: hasAudio,
        warning_count: warnings.filter((w) => !w.resolved && w.severity !== 'info').length,
        created_at: row.created_at,
        approved_at: row.approved_at,
      };
    });
  }

  getApprovedLibrary(): ExamLibrarySummary[] {
    return this.summarizeExaminations('approved');
  }

  getPendingConversions(): ExamLibrarySummary[] {
    return this.summarizeExaminations('pending');
  }

  updatePreviewMetadata(
    examId: string,
    patch: {
      title?: string;
      settings?: Partial<ExamSettings>;
      status?: ExamStatus;
    }
  ): void {
    const existing = this.db
      .prepare('SELECT title, settings_json, status FROM examinations WHERE id = ?')
      .get(examId) as unknown as { title: string; settings_json: string; status: ExamStatus } | undefined;
    if (!existing) throw new Error('Examination not found');

    const prevSettings = safeJsonParse<ExamSettings>(existing.settings_json, {
      listening_time_limit_seconds: 35 * 60,
      reading_time_limit_seconds: 60 * 60,
      section_order: ['listening', 'reading'],
      auto_submit_on_timeout: true,
      audio_max_plays: null,
      allow_audio_seek: true,
    });
    const mergedSettings = patch.settings ? { ...prevSettings, ...patch.settings } : prevSettings;

    withTransaction(this.db, () => {
      this.db
        .prepare('UPDATE examinations SET title = ?, settings_json = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(
          patch.title ?? existing.title,
          JSON.stringify(mergedSettings),
          patch.status ?? existing.status,
          new Date().toISOString(),
          examId
        );

      if (patch.settings?.listening_time_limit_seconds !== undefined) {
        this.db
          .prepare(
            `UPDATE examination_sections SET time_limit_seconds = ? WHERE examination_id = ? AND section_type = 'listening'`
          )
          .run(patch.settings.listening_time_limit_seconds, examId);
      }
      if (patch.settings?.reading_time_limit_seconds !== undefined) {
        this.db
          .prepare(
            `UPDATE examination_sections SET time_limit_seconds = ? WHERE examination_id = ? AND section_type = 'reading'`
          )
          .run(patch.settings.reading_time_limit_seconds, examId);
      }
    });
  }

  updatePart(
    examId: string,
    partId: string,
    patch: {
      title?: string;
      instructions?: string;
      passage_title?: string | null;
      passage_content?: string | null;
      audio_asset_id?: string | null;
    }
  ): void {
    const part = this.db
      .prepare(
        `SELECT p.* FROM parts p
         JOIN examination_sections s ON p.section_id = s.id
         WHERE p.id = ? AND s.examination_id = ?`
      )
      .get(partId, examId) as unknown as PartRow | undefined;
    if (!part) throw new Error('Part not found for this examination');

    this.db
      .prepare(
        `UPDATE parts SET title = ?, instructions = ?, passage_title = ?, passage_content = ?, audio_asset_id = ? WHERE id = ?`
      )
      .run(
        patch.title !== undefined ? patch.title : part.title,
        patch.instructions !== undefined ? patch.instructions : part.instructions,
        patch.passage_title !== undefined ? patch.passage_title : part.passage_title,
        patch.passage_content !== undefined ? patch.passage_content : part.passage_content,
        patch.audio_asset_id !== undefined ? patch.audio_asset_id : part.audio_asset_id,
        partId
      );

    this.recomputeWarnings(examId);
  }

  attachAudioToAllListeningParts(examId: string, audioAssetId: string, targetPartId?: string): void {
    if (targetPartId) {
      this.updatePart(examId, targetPartId, { audio_asset_id: audioAssetId });
      const candidate = this.getCandidateExamination(examId, undefined, true);
      if (candidate) {
        this.storage.saveExaminationSnapshot(examId, candidate);
      }
      return;
    }

    const parts = this.db
      .prepare(
        `SELECT p.id FROM parts p
         JOIN examination_sections s ON p.section_id = s.id
         WHERE s.examination_id = ? AND s.section_type = 'listening'
         ORDER BY p.ordering ASC`
      )
      .all(examId) as unknown as Array<{ id: string }>;

    if (parts.length === 0) throw new Error('No listening parts found');

    withTransaction(this.db, () => {
      for (const p of parts) {
        this.db
          .prepare('UPDATE parts SET audio_asset_id = ? WHERE id = ?')
          .run(audioAssetId, p.id);
      }
      this.db
        .prepare('UPDATE examinations SET updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), examId);
    });

    this.recomputeWarnings(examId);
    const candidate = this.getCandidateExamination(examId, undefined, true);
    if (candidate) {
      this.storage.saveExaminationSnapshot(examId, candidate);
    }
  }

  applyAnswerKeyUpdates(examId: string, updates: AnswerKeyBatchUpdateItem[]): void {
    const examExists = this.db
      .prepare('SELECT id FROM examinations WHERE id = ?')
      .get(examId) as { id: string } | undefined;
    if (!examExists) {
      throw new Error('Examination not found');
    }

    if (updates.length === 0) return;

    withTransaction(this.db, () => {
      for (const entry of updates) {
        const qInfo = this.db
          .prepare(
            `SELECT q.id, q.question_number, s.section_type
             FROM questions q
             JOIN parts p ON q.part_id = p.id
             JOIN examination_sections s ON p.section_id = s.id
             WHERE q.id = ? AND s.examination_id = ?`
          )
          .get(entry.question_id, examId) as
          | { id: string; question_number: number; section_type: SectionType }
          | undefined;

        if (!qInfo) {
          throw new Error(`Question ${entry.question_id} does not belong to this examination.`);
        }

        const hasValue = Array.isArray(entry.correct_answer)
          ? entry.correct_answer.some((v) => String(v).trim().length > 0)
          : String(entry.correct_answer ?? '').trim().length > 0;

        const nextConfidence: 'high' | 'uncertain' | 'missing' = hasValue
          ? entry.confidence === 'uncertain'
            ? 'uncertain'
            : 'high'
          : 'missing';

        const existing = this.db
          .prepare('SELECT id FROM answer_keys WHERE examination_id = ? AND question_id = ?')
          .get(examId, qInfo.id) as { id: string } | undefined;

        if (existing) {
          this.db
            .prepare(
              `UPDATE answer_keys
               SET correct_answer_json = ?, accepted_alternatives_json = ?, confidence = ?
               WHERE id = ?`
            )
            .run(
              JSON.stringify(entry.correct_answer),
              JSON.stringify(entry.accepted_alternatives ?? []),
              nextConfidence,
              existing.id
            );
        } else {
          this.db
            .prepare(
              `INSERT INTO answer_keys (
                id, examination_id, question_id, question_number, section_type,
                correct_answer_json, accepted_alternatives_json, scoring_config_json, confidence
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              `key_${crypto.randomUUID().slice(0, 12)}`,
              examId,
              qInfo.id,
              qInfo.question_number,
              qInfo.section_type,
              JSON.stringify(entry.correct_answer),
              JSON.stringify(entry.accepted_alternatives ?? []),
              JSON.stringify({ case_sensitive: false, strip_punctuation: true, exact_set_match: true, points: 1 }),
              nextConfidence
            );
        }
      }

      this.db
        .prepare('UPDATE examinations SET updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), examId);
    });

    this.recomputeWarnings(examId);
  }

  updateQuestionAndKey(
    examId: string,
    questionId: string,
    patch: {
      question_number?: number;
      question_type?: QuestionType;
      content?: string;
      options?: QuestionOption[];
      correct_answer?: string | string[];
      accepted_alternatives?: string[];
    }
  ): void {
    const qRow = this.db
      .prepare(
        `SELECT q.*, s.section_type FROM questions q
         JOIN parts p ON q.part_id = p.id
         JOIN examination_sections s ON p.section_id = s.id
         WHERE q.id = ? AND s.examination_id = ?`
      )
      .get(questionId, examId) as unknown as (QuestionRow & { section_type: SectionType }) | undefined;
    if (!qRow) throw new Error('Question not found');

    withTransaction(this.db, () => {
      this.db
        .prepare(
          `UPDATE questions SET question_number = ?, question_type = ?, content = ?, options_json = ? WHERE id = ?`
        )
        .run(
          patch.question_number ?? qRow.question_number,
          patch.question_type ?? qRow.question_type,
          patch.content !== undefined ? patch.content : qRow.content,
          patch.options !== undefined ? JSON.stringify(patch.options) : qRow.options_json,
          questionId
        );

      if (patch.correct_answer !== undefined || patch.accepted_alternatives !== undefined || patch.question_number !== undefined) {
        const keyRow = this.db
          .prepare('SELECT * FROM answer_keys WHERE question_id = ?')
          .get(questionId) as unknown as AnswerKeyRow | undefined;
        if (keyRow) {
          const nextCorrect =
            patch.correct_answer !== undefined
              ? patch.correct_answer
              : safeJsonParse<string | string[]>(keyRow.correct_answer_json, '');
          const nextAlt =
            patch.accepted_alternatives !== undefined
              ? patch.accepted_alternatives
              : safeJsonParse<string[]>(keyRow.accepted_alternatives_json, []);
          const hasValue = Array.isArray(nextCorrect)
            ? nextCorrect.length > 0
            : String(nextCorrect).trim().length > 0;

          this.db
            .prepare(
              `UPDATE answer_keys SET question_number = ?, correct_answer_json = ?, accepted_alternatives_json = ?, confidence = ? WHERE id = ?`
            )
            .run(
              patch.question_number ?? keyRow.question_number,
              JSON.stringify(nextCorrect),
              JSON.stringify(nextAlt),
              hasValue ? 'high' : 'missing',
              keyRow.id
            );
        }
      }
    });

    this.recomputeWarnings(examId);
  }

  recomputeWarnings(examId: string): void {
    const preview = this.getPreviewExamination(examId);
    if (!preview) return;

    const warnings: ConversionWarning[] = [];
    if (preview.ocr_used) {
      warnings.push({
        id: crypto.randomUUID(),
        code: preview.ocr_status === 'failed' ? 'ocr_failed' : 'ocr_used',
        severity: preview.ocr_status === 'failed' ? 'error' : 'warning',
        message:
          preview.ocr_status === 'failed'
            ? 'OCR failed to extract readable text from scanned pages.'
            : `OCR fallback ran (${preview.ocr_status ?? 'completed'}).`,
      });
    }

    const keyByQId = new Map(preview.answer_keys.map((k) => [k.question_id, k]));

    for (const sec of preview.sections) {
      if (sec.section_type === 'listening') {
        const hasAudio = sec.parts.some((p) => Boolean(p.audio_asset_id));
        if (!hasAudio && sec.parts.length > 0) {
          warnings.push({
            id: crypto.randomUUID(),
            code: 'missing_audio',
            severity: 'warning',
            section_type: 'listening',
            message: 'Listening section has no audio file attached.',
          });
        }
      }

      const seenNumbers = new Set<number>();
      for (const part of sec.parts) {
        for (const q of part.questions) {
          if (seenNumbers.has(q.question_number)) {
            warnings.push({
              id: crypto.randomUUID(),
              code: 'duplicate_question_number',
              severity: 'warning',
              section_type: sec.section_type,
              part_id: part.id,
              question_id: q.id,
              question_number: q.question_number,
              message: `Duplicate question number ${q.question_number} in ${sec.title}.`,
            });
          }
          seenNumbers.add(q.question_number);

          if (!q.content.trim() && !(q.metadata.prompt_in_audio && q.options.length > 0)) {
            warnings.push({
              id: crypto.randomUUID(),
              code: 'missing_content',
              severity: 'warning',
              section_type: sec.section_type,
              part_id: part.id,
              question_id: q.id,
              question_number: q.question_number,
              message: `Question ${q.question_number} (${sec.title}) has empty prompt text.`,
            });
          }

          const k = keyByQId.get(q.id);
          if (!k || k.confidence === 'missing') {
            warnings.push({
              id: crypto.randomUUID(),
              code: 'missing_answer_key',
              severity: 'warning',
              section_type: sec.section_type,
              part_id: part.id,
              question_id: q.id,
              question_number: q.question_number,
              message: `Missing answer key for ${sec.title} Q${q.question_number}.`,
            });
          }
        }
      }
    }

    this.db
      .prepare('UPDATE examinations SET warnings_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(warnings), new Date().toISOString(), examId);
  }

  approveExamination(examId: string): CandidateExamination {
    const preview = this.getPreviewExamination(examId);
    if (!preview) throw new Error('Examination not found');

    const totalQuestions = preview.sections.reduce(
      (sum, s) => sum + s.parts.reduce((ps, p) => ps + p.questions.length, 0),
      0
    );
    if (totalQuestions === 0) {
      throw new Error('Cannot approve an examination with zero questions');
    }

    const now = new Date().toISOString();
    this.db
      .prepare(`UPDATE examinations SET status = 'approved', approved_at = ?, updated_at = ? WHERE id = ?`)
      .run(now, now, examId);

    const candidate = this.getCandidateExamination(examId, undefined, true);
    if (!candidate) throw new Error('Failed to load approved examination');

    // Persist normalized candidate-only JSON snapshot (no answer keys!)
    this.storage.saveExaminationSnapshot(examId, candidate);
    return candidate;
  }

  deleteExamination(examId: string): void {
    const row = this.db
      .prepare('SELECT source_document FROM examinations WHERE id = ?')
      .get(examId) as unknown as { source_document: string } | undefined;
    if (!row) return;

    this.db.prepare('DELETE FROM examinations WHERE id = ?').run(examId);
    this.storage.deleteExaminationFiles(examId, row.source_document);
  }

  // ==================== EXAMINATION ATTEMPT ENGINE ====================

  startAttempt(examId: string, mode: ExamMode): AttemptState {
    const exam = this.getCandidateExamination(examId, undefined, true);
    if (!exam) {
      throw new Error('Approved examination not found');
    }

    const availableSections = exam.sections.map((s) => s.section_type);
    if (mode === 'listening' && !availableSections.includes('listening')) {
      throw new Error('This examination does not have a Listening section');
    }
    if (mode === 'reading' && !availableSections.includes('reading')) {
      throw new Error('This examination does not have a Reading section');
    }
    if (mode === 'full_mock' && (!availableSections.includes('listening') || !availableSections.includes('reading'))) {
      throw new Error('Full Mock requires both Listening and Reading sections');
    }

    const listeningLimit =
      exam.sections.find((s) => s.section_type === 'listening')?.time_limit_seconds ??
      exam.settings.listening_time_limit_seconds;
    const readingLimit =
      exam.sections.find((s) => s.section_type === 'reading')?.time_limit_seconds ??
      exam.settings.reading_time_limit_seconds;

    const firstSection: SectionType =
      mode === 'full_mock'
        ? exam.settings.section_order[0] ?? 'listening'
        : mode;

    const totalTimeLimit =
      mode === 'full_mock'
        ? listeningLimit + readingLimit
        : mode === 'listening'
        ? listeningLimit
        : readingLimit;

    const attemptId = `att_${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO attempts (
          id, examination_id, mode, status, current_section,
          started_at, section_started_at, submitted_at,
          time_limit_seconds, section_time_limits_json, section_elapsed_json
        ) VALUES (?, ?, ?, 'in_progress', ?, ?, ?, NULL, ?, ?, ?)`
      )
      .run(
        attemptId,
        examId,
        mode,
        firstSection,
        now,
        now,
        totalTimeLimit,
        JSON.stringify({ listening: listeningLimit, reading: readingLimit }),
        JSON.stringify({ listening: 0, reading: 0 })
      );

    return this.getAttemptState(attemptId)!;
  }

  private computeRemainingSeconds(row: AttemptRow): number {
    if (row.status !== 'in_progress') return 0;
    const limits = safeJsonParse<Record<SectionType, number>>(row.section_time_limits_json, {
      listening: 35 * 60,
      reading: 60 * 60,
    });
    const elapsedPrior = safeJsonParse<Record<SectionType, number>>(row.section_elapsed_json, {
      listening: 0,
      reading: 0,
    });

    if (row.mode === 'full_mock') {
      const currentLimit = limits[row.current_section] ?? 35 * 60;
      const currentElapsed = Math.floor(
        (Date.now() - new Date(row.section_started_at).getTime()) / 1000
      );
      const secRemaining = Math.max(0, currentLimit - (elapsedPrior[row.current_section] ?? 0) - currentElapsed);
      return secRemaining;
    }

    const totalElapsed = Math.floor((Date.now() - new Date(row.started_at).getTime()) / 1000);
    return Math.max(0, row.time_limit_seconds - totalElapsed);
  }

  getAttemptState(attemptId: string): AttemptState | null {
    const row = this.db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(attemptId) as unknown as AttemptRow | undefined;
    if (!row) return null;

    const allowedSections: SectionType[] =
      row.mode === 'full_mock' ? ['listening', 'reading'] : [row.mode];
    const exam = this.getCandidateExamination(row.examination_id, allowedSections, false);
    if (!exam) return null;

    let remaining = this.computeRemainingSeconds(row);

    // Server-side auto-submit if time expired on an active attempt
    if (row.status === 'in_progress' && remaining <= 0 && exam.settings.auto_submit_on_timeout) {
      if (row.mode === 'full_mock') {
        const order = exam.settings.section_order ?? ['listening', 'reading'];
        const nextIdx = order.indexOf(row.current_section) + 1;
        if (nextIdx < order.length) {
          this.switchAttemptSection(attemptId, order[nextIdx]);
          return this.getAttemptState(attemptId);
        }
      }
      this.submitAttempt(attemptId, 'expired');
      const updated = this.db
        .prepare('SELECT * FROM attempts WHERE id = ?')
        .get(attemptId) as unknown as AttemptRow;
      row.status = updated.status;
      row.submitted_at = updated.submitted_at;
      remaining = 0;
    }

    const respRows = this.db
      .prepare('SELECT question_id, response_json, flagged FROM candidate_responses WHERE attempt_id = ?')
      .all(attemptId) as unknown as Array<{ question_id: string; response_json: string; flagged: number }>;

    const responses: Record<string, CandidateResponsePayload> = {};
    for (const rr of respRows) {
      responses[rr.question_id] = {
        question_id: rr.question_id,
        response: safeJsonParse<string | string[] | null>(rr.response_json, null),
        flagged: Boolean(rr.flagged),
      };
    }

    return {
      id: row.id,
      examination_id: row.examination_id,
      mode: row.mode,
      status: row.status,
      current_section: row.current_section,
      started_at: row.started_at,
      section_started_at: row.section_started_at,
      submitted_at: row.submitted_at,
      time_limit_seconds: row.time_limit_seconds,
      section_time_limits: safeJsonParse(row.section_time_limits_json, {
        listening: 35 * 60,
        reading: 60 * 60,
      }),
      section_elapsed: safeJsonParse(row.section_elapsed_json, { listening: 0, reading: 0 }),
      remaining_seconds: remaining,
      examination: exam,
      responses,
    };
  }

  saveResponse(
    attemptId: string,
    questionId: string,
    response: string | string[] | null,
    flagged: boolean
  ): CandidateResponsePayload {
    const attempt = this.db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(attemptId) as unknown as AttemptRow | undefined;
    if (!attempt) throw new Error('Attempt not found');
    if (attempt.status !== 'in_progress') {
      throw new Error('Cannot modify responses after examination has been submitted');
    }

    // Verify question belongs to this attempt's examination
    const qCheck = this.db
      .prepare(
        `SELECT q.id FROM questions q
         JOIN parts p ON q.part_id = p.id
         JOIN examination_sections s ON p.section_id = s.id
         WHERE q.id = ? AND s.examination_id = ?`
      )
      .get(questionId, attempt.examination_id);
    if (!qCheck) {
      throw new Error('Question does not belong to this examination');
    }

    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT id FROM candidate_responses WHERE attempt_id = ? AND question_id = ?')
      .get(attemptId, questionId) as unknown as { id: string } | undefined;

    if (existing) {
      this.db
        .prepare('UPDATE candidate_responses SET response_json = ?, flagged = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(response), flagged ? 1 : 0, now, existing.id);
    } else {
      this.db
        .prepare(
          `INSERT INTO candidate_responses (id, attempt_id, question_id, response_json, flagged, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          `resp_${crypto.randomUUID().slice(0, 12)}`,
          attemptId,
          questionId,
          JSON.stringify(response),
          flagged ? 1 : 0,
          now
        );
    }

    return { question_id: questionId, response, flagged };
  }

  switchAttemptSection(attemptId: string, nextSection: SectionType): AttemptState {
    const attempt = this.db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .get(attemptId) as unknown as AttemptRow | undefined;
    if (!attempt) throw new Error('Attempt not found');
    if (attempt.mode !== 'full_mock') throw new Error('Section switching is only available in Full Mock mode');
    if (attempt.status !== 'in_progress') throw new Error('Attempt is already submitted');
    if (attempt.current_section === nextSection) return this.getAttemptState(attemptId)!;

    const elapsedMap = safeJsonParse<Record<SectionType, number>>(attempt.section_elapsed_json, {
      listening: 0,
      reading: 0,
    });
    const delta = Math.max(
      0,
      Math.floor((Date.now() - new Date(attempt.section_started_at).getTime()) / 1000)
    );
    elapsedMap[attempt.current_section] = (elapsedMap[attempt.current_section] ?? 0) + delta;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE attempts SET current_section = ?, section_started_at = ?, section_elapsed_json = ? WHERE id = ?`
      )
      .run(nextSection, now, JSON.stringify(elapsedMap), attemptId);

    return this.getAttemptState(attemptId)!;
  }

  submitAttempt(attemptId: string, finalStatus: 'submitted' | 'expired' = 'submitted'): ExamResult {
    return withTransaction(this.db, () => {
      const attempt = this.db
        .prepare('SELECT * FROM attempts WHERE id = ?')
        .get(attemptId) as unknown as AttemptRow | undefined;
      if (!attempt) throw new Error('Attempt not found');

      // Idempotent if already submitted
      const existingResult = this.getResult(attemptId);
      if (existingResult) return existingResult;

      const allowedSections: SectionType[] =
        attempt.mode === 'full_mock' ? ['listening', 'reading'] : [attempt.mode];
      const exam = this.getCandidateExamination(attempt.examination_id, allowedSections, false);
      if (!exam) throw new Error('Examination not found');

      const keyRows = this.db
        .prepare('SELECT * FROM answer_keys WHERE examination_id = ?')
        .all(attempt.examination_id) as unknown as AnswerKeyRow[];

      const keysByQId = new Map<string, AnswerKeyEntry>();
      for (const kr of keyRows) {
        keysByQId.set(kr.question_id, {
          id: kr.id,
          examination_id: kr.examination_id,
          question_id: kr.question_id,
          question_number: kr.question_number,
          section_type: kr.section_type,
          correct_answer: safeJsonParse<string | string[]>(kr.correct_answer_json, ''),
          accepted_alternatives: safeJsonParse<string[]>(kr.accepted_alternatives_json, []),
          scoring_config: safeJsonParse(kr.scoring_config_json, {}),
          confidence: kr.confidence,
        });
      }

      const respRows = this.db
        .prepare('SELECT question_id, response_json, flagged FROM candidate_responses WHERE attempt_id = ?')
        .all(attemptId) as unknown as Array<{ question_id: string; response_json: string; flagged: number }>;

      const respByQId = new Map<string, CandidateResponsePayload>();
      for (const rr of respRows) {
        respByQId.set(rr.question_id, {
          question_id: rr.question_id,
          response: safeJsonParse<string | string[] | null>(rr.response_json, null),
          flagged: Boolean(rr.flagged),
        });
      }

      const submittedAt = new Date().toISOString();
      const resultId = `res_${crypto.randomUUID().slice(0, 12)}`;

      const result = scoreExaminationAttempt({
        resultId,
        attemptId,
        examinationId: exam.id,
        examinationTitle: exam.title,
        mode: attempt.mode,
        startedAt: attempt.started_at,
        submittedAt,
        sections: exam.sections,
        answerKeysByQuestionId: keysByQId,
        responsesByQuestionId: respByQId,
      });

      this.db
        .prepare(`UPDATE attempts SET status = ?, submitted_at = ? WHERE id = ?`)
        .run(finalStatus, submittedAt, attemptId);

      this.db
        .prepare(
          `INSERT INTO results (
            id, attempt_id, examination_id, listening_score, listening_total,
            reading_score, reading_total, overall_raw_score, overall_total,
            correct_count, incorrect_count, unanswered_count, details_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          result.id,
          result.attempt_id,
          result.examination_id,
          result.listening_score,
          result.listening_total,
          result.reading_score,
          result.reading_total,
          result.overall_raw_score,
          result.overall_total,
          result.correct_count,
          result.incorrect_count,
          result.unanswered_count,
          JSON.stringify(result.details),
          submittedAt
        );

      return result;
    });
  }

  getResult(attemptId: string): ExamResult | null {
    const row = this.db
      .prepare(
        `SELECT r.*, a.mode, a.started_at, a.submitted_at, a.status, e.title as exam_title
         FROM results r
         JOIN attempts a ON r.attempt_id = a.id
         JOIN examinations e ON r.examination_id = e.id
         WHERE r.attempt_id = ?`
      )
      .get(attemptId) as unknown as
      | {
          id: string;
          attempt_id: string;
          examination_id: string;
          exam_title: string;
          mode: ExamMode;
          started_at: string;
          submitted_at: string;
          status: string;
          listening_score: number | null;
          listening_total: number | null;
          reading_score: number | null;
          reading_total: number | null;
          overall_raw_score: number;
          overall_total: number;
          correct_count: number;
          incorrect_count: number;
          unanswered_count: number;
          details_json: string;
        }
      | undefined;

    if (!row || row.status === 'in_progress') return null;

    return {
      id: row.id,
      attempt_id: row.attempt_id,
      examination_id: row.examination_id,
      examination_title: row.exam_title,
      mode: row.mode,
      started_at: row.started_at,
      submitted_at: row.submitted_at,
      listening_score: row.listening_score,
      listening_total: row.listening_total,
      reading_score: row.reading_score,
      reading_total: row.reading_total,
      overall_raw_score: row.overall_raw_score,
      overall_total: row.overall_total,
      correct_count: row.correct_count,
      incorrect_count: row.incorrect_count,
      unanswered_count: row.unanswered_count,
      details: safeJsonParse(row.details_json, []),
    };
  }

  getAttemptHistory(): AttemptHistoryItem[] {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.examination_id, e.title as examination_title, a.mode, a.status,
                a.started_at, a.submitted_at, r.overall_raw_score, r.overall_total,
                r.listening_score, r.listening_total, r.reading_score, r.reading_total
         FROM attempts a
         JOIN examinations e ON a.examination_id = e.id
         LEFT JOIN results r ON r.attempt_id = a.id
         ORDER BY a.started_at DESC
         LIMIT 50`
      )
      .all() as unknown as AttemptHistoryItem[];

    return rows;
  }
}
