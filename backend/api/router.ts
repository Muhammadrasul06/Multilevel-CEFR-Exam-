import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import type { DatabaseSync } from 'node:sqlite';
import type { LocalStorageService } from '../core/storage.ts';
import { ExamRepository } from '../services/examination/exam_repository.ts';
import {
  DocumentConversionService,
  DocumentValidationError,
} from '../services/document_processing/conversion_service.ts';
import type {
  AnswerKeyBatchUpdateItem,
  ExamMode,
  QuestionOption,
  QuestionType,
  SectionType,
} from '../../shared/types.ts';
import {
  AnswerKeyRecognitionError,
  recognizeAnswerKeysFromDocument,
} from '../services/answer_key_extractor/answer_key_recognition_service.ts';

const ALLOWED_AUDIO_EXTS = new Set([
  '.mp3',
  '.wav',
  '.ogg',
  '.oga',
  '.opus',
  '.m4a',
  '.mp4',
  '.aac',
  '.webm',
  '.flac',
  '.mpeg',
  '.mpga',
]);

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.mpeg': 'audio/mpeg',
  '.mpga': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
};

const MIME_TO_AUDIO_EXT: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/wave': '.wav',
  'audio/x-wav': '.wav',
  'audio/vnd.wave': '.wav',
  'audio/ogg': '.ogg',
  'application/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/m4a': '.m4a',
  'audio/aac': '.aac',
  'audio/x-aac': '.aac',
  'audio/webm': '.webm',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
};

const MAX_AUDIO_BYTES = 150 * 1024 * 1024;
const AUDIO_CHUNK_SIZE = 4 * 1024 * 1024;

function resolveAudioFormat(
  filename: string,
  declaredMime: string
): { ext: string; mimeType: string } | null {
  const rawExt = path.extname(filename || '').toLowerCase();
  const normMime = (declaredMime || '').split(';')[0].trim().toLowerCase();

  if (ALLOWED_AUDIO_EXTS.has(rawExt)) {
    return {
      ext: rawExt,
      mimeType: ALLOWED_AUDIO_MIMES[rawExt] || (normMime.startsWith('audio/') ? normMime : 'audio/mpeg'),
    };
  }

  if (normMime && MIME_TO_AUDIO_EXT[normMime]) {
    const inferredExt = MIME_TO_AUDIO_EXT[normMime];
    return {
      ext: inferredExt,
      mimeType: ALLOWED_AUDIO_MIMES[inferredExt] || normMime,
    };
  }

  if (!rawExt && normMime.startsWith('audio/')) {
    return { ext: '.audio', mimeType: normMime };
  }

  return null;
}

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function createApiRouter(db: DatabaseSync, storage: LocalStorageService): express.Router {
  const router = express.Router();
  const repo = new ExamRepository(db, storage);
  const converter = new DocumentConversionService(storage, repo);

  const docUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024 },
  });

  const mediaUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_AUDIO_BYTES },
  });

  const answerSheetUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'saffron' });
  });

  // ==================== CONVERSION & UPLOAD ROUTES ====================

  router.post('/conversions/upload', docUpload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No file provided. Select a PDF or DOCX document.' });
        return;
      }
      const preview = await converter.convertDocument(req.file.originalname, req.file.buffer);
      res.status(201).json(preview);
    } catch (err) {
      if (err instanceof DocumentValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Document conversion failed';
      res.status(422).json({ error: message });
    }
  });

  router.get('/conversions', (_req, res) => {
    res.json({ conversions: repo.getPendingConversions() });
  });

  router.get('/conversions/:id', (req, res) => {
    const preview = repo.getPreviewExamination(req.params.id);
    if (!preview) {
      res.status(404).json({ error: 'Conversion not found' });
      return;
    }
    res.json(preview);
  });

  router.post('/conversions/:id/reprocess', async (req, res) => {
    try {
      const preview = await converter.reprocessExamination(req.params.id);
      res.json(preview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reprocessing failed';
      res.status(400).json({ error: msg });
    }
  });

  router.patch('/conversions/:id/metadata', (req, res) => {
    try {
      const { title, settings } = req.body as { title?: string; settings?: Record<string, unknown> };
      repo.updatePreviewMetadata(req.params.id, { title, settings });
      res.json(repo.getPreviewExamination(req.params.id));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Update failed' });
    }
  });

  router.patch('/conversions/:id/parts/:partId', (req, res) => {
    try {
      const { title, instructions, passage_title, passage_content, audio_asset_id } = req.body as {
        title?: string;
        instructions?: string;
        passage_title?: string | null;
        passage_content?: string | null;
        audio_asset_id?: string | null;
      };
      repo.updatePart(req.params.id, req.params.partId, {
        title,
        instructions,
        passage_title,
        passage_content,
        audio_asset_id,
      });
      res.json(repo.getPreviewExamination(req.params.id));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Part update failed' });
    }
  });

  router.patch('/conversions/:id/questions/:questionId', (req, res) => {
    try {
      const {
        question_number,
        question_type,
        content,
        options,
        correct_answer,
        accepted_alternatives,
      } = req.body as {
        question_number?: number;
        question_type?: QuestionType;
        content?: string;
        options?: QuestionOption[];
        correct_answer?: string | string[];
        accepted_alternatives?: string[];
      };

      repo.updateQuestionAndKey(req.params.id, req.params.questionId, {
        question_number,
        question_type,
        content,
        options,
        correct_answer,
        accepted_alternatives,
      });
      res.json(repo.getPreviewExamination(req.params.id));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Question update failed' });
    }
  });

  router.post('/conversions/:id/audio', mediaUpload.single('file'), (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No audio file uploaded.' });
        return;
      }
      if (!req.file.buffer || req.file.buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded audio file is empty (0 bytes).' });
        return;
      }

      const resolvedFormat = resolveAudioFormat(req.file.originalname, req.file.mimetype);
      if (!resolvedFormat) {
        res.status(400).json({
          error:
            'Unsupported audio format. Allowed: MP3, WAV, OGG, OPUS, M4A, AAC, FLAC, WEBM.',
        });
        return;
      }

      const examId = req.params.id;
      const preview = repo.getPreviewExamination(examId);
      if (!preview) {
        res.status(404).json({ error: 'Examination not found' });
        return;
      }

      const assetId = `aud_${crypto.randomUUID().slice(0, 12)}`;
      const safeBaseName = storage.sanitizeFilename(req.file.originalname);
      const safeName = path.extname(safeBaseName) ? safeBaseName : `${safeBaseName}${resolvedFormat.ext}`;
      const location = storage.saveAsset(examId, assetId, safeName, req.file.buffer);

      repo.addAsset(examId, {
        id: assetId,
        examination_id: examId,
        asset_type: 'audio',
        storage_location: location,
        original_filename: safeName,
        mime_type: resolvedFormat.mimeType,
        size_bytes: req.file.buffer.length,
        page_number: null,
        url: `/api/assets/${assetId}`,
        metadata: {},
      });

      const targetPartId =
        typeof req.body?.part_id === 'string' && req.body.part_id ? req.body.part_id : undefined;
      repo.attachAudioToAllListeningParts(examId, assetId, targetPartId);
      res.status(201).json(repo.getPreviewExamination(examId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Audio upload failed' });
    }
  });

  // Chunked audio upload routes to reliably handle large Listening recordings (> 32 MiB proxy limits)
  router.post('/conversions/:id/audio/init', (req, res) => {
    try {
      const examId = req.params.id;
      const preview = repo.getPreviewExamination(examId);
      if (!preview) {
        res.status(404).json({ error: 'Examination not found' });
        return;
      }

      const { filename, mimeType, totalBytes, totalChunks, partId } = req.body as {
        filename?: string;
        mimeType?: string;
        totalBytes?: number;
        totalChunks?: number;
        partId?: string;
      };

      if (!filename || typeof filename !== 'string') {
        res.status(400).json({ error: 'Audio filename is required.' });
        return;
      }
      if (!Number.isFinite(totalBytes) || !totalBytes || totalBytes <= 0) {
        res.status(400).json({ error: 'Uploaded audio file is empty (0 bytes).' });
        return;
      }
      if (totalBytes > MAX_AUDIO_BYTES) {
        res.status(413).json({ error: 'Audio file exceeds maximum supported size (150 MB).' });
        return;
      }
      if (!Number.isInteger(totalChunks) || !totalChunks || totalChunks < 1 || totalChunks > 200) {
        res.status(400).json({ error: 'Invalid chunk count for audio upload.' });
        return;
      }

      const resolvedFormat = resolveAudioFormat(filename, mimeType || '');
      if (!resolvedFormat) {
        res.status(400).json({
          error:
            'Unsupported audio format. Allowed: MP3, WAV, OGG, OPUS, M4A, AAC, FLAC, WEBM.',
        });
        return;
      }

      const listeningSec = preview.sections.find((s) => s.section_type === 'listening');
      if (!listeningSec || listeningSec.parts.length === 0) {
        res.status(400).json({ error: 'This examination has no Listening parts to attach audio to.' });
        return;
      }

      const safeBaseName = storage.sanitizeFilename(filename);
      const safeName = path.extname(safeBaseName) ? safeBaseName : `${safeBaseName}${resolvedFormat.ext}`;
      const uploadId = `audup_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

      storage.initTempUpload(uploadId, {
        examId,
        originalFilename: safeName,
        mimeType: resolvedFormat.mimeType,
        totalBytes,
        totalChunks,
        targetPartId: typeof partId === 'string' && partId ? partId : undefined,
      });

      res.status(201).json({ uploadId, chunkSize: AUDIO_CHUNK_SIZE });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to initialize audio upload' });
    }
  });

  router.put(
    '/conversions/:id/audio/chunk/:uploadId',
    express.raw({ type: '*/*', limit: '10mb' }),
    (req, res) => {
      try {
        const meta = storage.getTempUploadMeta(req.params.uploadId);
        if (!meta || meta.examId !== req.params.id) {
          res.status(404).json({ error: 'Audio upload session not found or expired.' });
          return;
        }
        const index = Number(req.query.index);
        if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) {
          res.status(400).json({ error: 'Invalid audio chunk index.' });
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: `Audio chunk ${index + 1} is empty.` });
          return;
        }

        storage.saveTempChunk(req.params.uploadId, index, req.body);
        res.json({ receivedIndex: index, bytes: req.body.length });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to store audio chunk' });
      }
    }
  );

  router.post('/conversions/:id/audio/complete/:uploadId', (req, res) => {
    const uploadId = req.params.uploadId;
    try {
      const meta = storage.getTempUploadMeta(uploadId);
      if (!meta || meta.examId !== req.params.id) {
        res.status(404).json({ error: 'Audio upload session not found or expired.' });
        return;
      }

      const assetId = `aud_${crypto.randomUUID().slice(0, 12)}`;
      const ext = path.extname(meta.originalFilename) || '.audio';
      const { storageLocation, sizeBytes } = storage.finalizeTempUploadAsset(
        uploadId,
        meta.examId,
        assetId,
        meta.originalFilename,
        meta.totalChunks,
        ext
      );

      repo.addAsset(meta.examId, {
        id: assetId,
        examination_id: meta.examId,
        asset_type: 'audio',
        storage_location: storageLocation,
        original_filename: meta.originalFilename,
        mime_type: meta.mimeType,
        size_bytes: sizeBytes,
        page_number: null,
        url: `/api/assets/${assetId}`,
        metadata: {},
      });

      repo.attachAudioToAllListeningParts(meta.examId, assetId, meta.targetPartId);
      res.status(201).json(repo.getPreviewExamination(meta.examId));
    } catch (err) {
      storage.cleanupTempUpload(uploadId);
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to finalize audio upload' });
    }
  });

  // ==================== ANSWER KEY RECOGNITION ROUTES ====================

  router.post(
    '/conversions/:id/answer-keys/recognize',
    answerSheetUpload.single('file'),
    async (req, res) => {
      try {
        const preview = repo.getPreviewExamination(req.params.id);
        if (!preview) {
          res.status(404).json({ error: 'Examination not found' });
          return;
        }
        if (!req.file) {
          res.status(400).json({ error: 'No answer sheet file provided. Upload a PDF, JPG, or PNG.' });
          return;
        }

        const result = await recognizeAnswerKeysFromDocument(
          preview,
          req.file.originalname,
          req.file.mimetype,
          req.file.buffer
        );
        res.json(result);
      } catch (err) {
        if (err instanceof AnswerKeyRecognitionError) {
          res.status(400).json({ error: err.message });
          return;
        }
        res.status(422).json({
          error: err instanceof Error ? err.message : 'Failed to recognize answer keys from document.',
        });
      }
    }
  );

  router.post('/conversions/:id/answer-keys/apply', (req, res) => {
    try {
      const { entries } = req.body as { entries?: AnswerKeyBatchUpdateItem[] };
      if (!Array.isArray(entries) || entries.length === 0) {
        res.status(400).json({ error: 'Select at least one answer key entry to save.' });
        return;
      }

      for (const item of entries) {
        if (!item || typeof item.question_id !== 'string' || !item.question_id.trim()) {
          res.status(400).json({ error: 'Every answer entry must target a valid examination question.' });
          return;
        }
      }

      repo.applyAnswerKeyUpdates(req.params.id, entries);
      const updated = repo.getPreviewExamination(req.params.id);
      if (!updated) {
        res.status(404).json({ error: 'Examination not found' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save recognized answer keys',
      });
    }
  });

  router.post('/conversions/:id/images', mediaUpload.single('file'), (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No image file uploaded' });
        return;
      }
      const ext = path.extname(req.file.originalname).toLowerCase();
      if (!ALLOWED_IMAGE_EXTS.has(ext)) {
        res.status(400).json({ error: 'Unsupported image format. Allowed: PNG, JPG, WEBP, GIF.' });
        return;
      }

      const examId = req.params.id;
      const preview = repo.getPreviewExamination(examId);
      if (!preview) {
        res.status(404).json({ error: 'Examination not found' });
        return;
      }

      const assetId = `img_${crypto.randomUUID().slice(0, 12)}`;
      const safeName = storage.sanitizeFilename(req.file.originalname);
      const location = storage.saveAsset(examId, assetId, safeName, req.file.buffer);
      const mimeType = ALLOWED_IMAGE_MIMES[ext] || 'image/png';
      const partId = typeof req.body?.part_id === 'string' ? req.body.part_id : undefined;

      repo.addAsset(examId, {
        id: assetId,
        examination_id: examId,
        asset_type: 'map',
        storage_location: location,
        original_filename: safeName,
        mime_type: mimeType,
        size_bytes: req.file.buffer.length,
        page_number: null,
        url: `/api/assets/${assetId}`,
        metadata: {},
      });

      if (partId) {
        const partRow = db.prepare('SELECT metadata_json FROM parts WHERE id = ?').get(partId) as
          | { metadata_json: string }
          | undefined;
        if (partRow) {
          const meta = JSON.parse(partRow.metadata_json || '{}') as { asset_ids?: string[] };
          const nextIds = [...(meta.asset_ids ?? []), assetId];
          db.prepare('UPDATE parts SET metadata_json = ? WHERE id = ?').run(
            JSON.stringify({ ...meta, asset_ids: nextIds }),
            partId
          );
        }
      }

      repo.recomputeWarnings(examId);
      res.status(201).json(repo.getPreviewExamination(examId));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Image upload failed' });
    }
  });

  router.post('/conversions/:id/approve', (req, res) => {
    try {
      const approved = repo.approveExamination(req.params.id);
      res.json(approved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed' });
    }
  });

  router.delete('/conversions/:id', (req, res) => {
    repo.deleteExamination(req.params.id);
    res.json({ deleted: true });
  });

  // ==================== EXAMINATION LIBRARY ROUTES ====================

  router.get('/exams', (_req, res) => {
    res.json({ exams: repo.getApprovedLibrary() });
  });

  // Candidate-safe details (NEVER includes answer keys)
  router.get('/exams/:id/candidate', (req, res) => {
    const exam = repo.getCandidateExamination(req.params.id, undefined, true);
    if (!exam) {
      res.status(404).json({ error: 'Approved examination not found' });
      return;
    }
    res.json(exam);
  });

  router.get('/exams/:id/export', (req, res) => {
    const exam = repo.getCandidateExamination(req.params.id, undefined, true);
    if (!exam) {
      res.status(404).json({ error: 'Approved examination not found' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${storage.sanitizeFilename(exam.title)}.json"`);
    res.json(exam);
  });

  router.delete('/exams/:id', (req, res) => {
    repo.deleteExamination(req.params.id);
    res.json({ deleted: true });
  });

  // ==================== ASSET STREAMING ROUTE ====================

  router.get('/assets/:assetId', (req, res) => {
    const asset = repo.getAssetById(req.params.assetId);
    if (!asset) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }

    try {
      const filePath = storage.getAssetPath(asset.storage_location);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Asset file missing on disk' });
        return;
      }
      res.setHeader('Content-Type', asset.mime_type);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.sendFile(filePath);
    } catch {
      res.status(403).json({ error: 'Invalid asset path' });
    }
  });

  // ==================== ATTEMPT & SCORING ROUTES ====================

  router.get('/attempts', (_req, res) => {
    res.json({ attempts: repo.getAttemptHistory() });
  });

  router.post('/attempts/start', (req, res) => {
    try {
      const { examination_id, mode } = req.body as {
        examination_id?: string;
        mode?: ExamMode;
      };
      if (!examination_id || !mode || !['listening', 'reading', 'full_mock'].includes(mode)) {
        res.status(400).json({ error: 'Valid examination_id and mode (listening | reading | full_mock) are required.' });
        return;
      }
      const state = repo.startAttempt(examination_id, mode);
      res.status(201).json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start attempt' });
    }
  });

  router.get('/attempts/:attemptId', (req, res) => {
    const state = repo.getAttemptState(req.params.attemptId);
    if (!state) {
      res.status(404).json({ error: 'Attempt not found' });
      return;
    }
    res.json(state);
  });

  router.patch('/attempts/:attemptId/responses', (req, res) => {
    try {
      const { question_id, response, flagged } = req.body as {
        question_id?: string;
        response?: string | string[] | null;
        flagged?: boolean;
      };
      if (!question_id) {
        res.status(400).json({ error: 'question_id is required' });
        return;
      }
      const saved = repo.saveResponse(
        req.params.attemptId,
        question_id,
        response ?? null,
        Boolean(flagged)
      );
      res.json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save response' });
    }
  });

  router.post('/attempts/:attemptId/switch-section', (req, res) => {
    try {
      const { section } = req.body as { section?: SectionType };
      if (section !== 'listening' && section !== 'reading') {
        res.status(400).json({ error: 'Valid section (listening | reading) is required' });
        return;
      }
      const state = repo.switchAttemptSection(req.params.attemptId, section);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to switch section' });
    }
  });

  router.post('/attempts/:attemptId/submit', (req, res) => {
    try {
      const result = repo.submitAttempt(req.params.attemptId, 'submitted');
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Submission failed' });
    }
  });

  router.get('/attempts/:attemptId/result', (req, res) => {
    const result = repo.getResult(req.params.attemptId);
    if (!result) {
      res.status(404).json({ error: 'Result not found or attempt has not been submitted yet.' });
      return;
    }
    res.json(result);
  });

  // Upload & body error handler (always JSON so frontend surfaces readable errors)
  router.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed size.' });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    if (err instanceof Error) {
      const status =
        'status' in err && typeof (err as { status?: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 400;
      res.status(status).json({ error: err.message });
      return;
    }
    next(err);
  });

  return router;
}
