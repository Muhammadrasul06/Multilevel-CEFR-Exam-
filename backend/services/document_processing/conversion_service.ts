import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AssetRecord, PreviewExamination, SourceFormat } from '../../../shared/types.ts';
import type { LocalStorageService } from '../../core/storage.ts';
import type { ExamRepository } from '../examination/exam_repository.ts';
import { extractPdfDocument } from '../pdf_parser/pdf_extractor.ts';
import { extractDocxDocument } from '../docx_parser/docx_extractor.ts';
import { parseCefrDocument } from '../cefr_parser/cefr_parser.ts';

export class DocumentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentValidationError';
  }
}

export function validateUploadedDocument(filename: string, buffer: Buffer): SourceFormat {
  if (!buffer || buffer.length === 0) {
    throw new DocumentValidationError('Uploaded file is empty.');
  }
  if (buffer.length > 50 * 1024 * 1024) {
    throw new DocumentValidationError('Document exceeds the 50 MB size limit.');
  }

  const ext = path.extname(filename).toLowerCase();
  if (ext === '.pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      throw new DocumentValidationError('File extension is .pdf, but file header is not a valid PDF.');
    }
    return 'pdf';
  }

  if (ext === '.docx') {
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new DocumentValidationError('File extension is .docx, but file is not a valid DOCX archive.');
    }
    return 'docx';
  }

  throw new DocumentValidationError('Unsupported file format. Please upload a .pdf or .docx file.');
}

export class DocumentConversionService {
  constructor(
    private readonly storage: LocalStorageService,
    private readonly repo: ExamRepository
  ) {}

  async convertDocument(
    originalFilename: string,
    buffer: Buffer
  ): Promise<PreviewExamination> {
    const format = validateUploadedDocument(originalFilename, buffer);
    const examId = `exam_${crypto.randomUUID().slice(0, 12)}`;
    const safeFilename = this.storage.sanitizeFilename(originalFilename);
    const sourceLocation = this.storage.saveOriginal(examId, safeFilename, buffer);

    try {
      const preview = await this.runExtractionAndParse(examId, format, safeFilename, buffer);
      const savedAssets = preview.assets.map((record) => ({ record }));
      this.repo.saveConvertedExamination(preview, sourceLocation, savedAssets);
      return this.repo.getPreviewExamination(examId)!;
    } catch (err) {
      // Cleanup saved files if extraction crashes completely before DB insert
      this.storage.deleteExaminationFiles(examId, sourceLocation);
      const msg = err instanceof Error ? err.message : 'Unknown document processing error';
      throw new Error(`Failed to process ${format.toUpperCase()} document: ${msg}`);
    }
  }

  async reprocessExamination(examId: string): Promise<PreviewExamination> {
    const existing = this.repo.getPreviewExamination(examId);
    if (!existing) throw new Error('Conversion record not found');

    const row = (this.repo as unknown as { db: import('node:sqlite').DatabaseSync }).db
      .prepare('SELECT source_document, source_format, original_filename FROM examinations WHERE id = ?')
      .get(examId) as { source_document: string; source_format: SourceFormat; original_filename: string } | undefined;

    if (!row) throw new Error('Source document metadata not found');
    const origPath = this.storage.getOriginalPath(row.source_document);
    if (!fs.existsSync(origPath)) {
      throw new Error('Original source file is missing from storage');
    }

    const buffer = fs.readFileSync(origPath);
    // Preserve manually uploaded audio assets before wiping parsed structure
    const audioAssets = existing.assets.filter((a) => a.asset_type === 'audio');

    const reparsed = await this.runExtractionAndParse(
      examId,
      row.source_format,
      row.original_filename,
      buffer
    );

    // Delete old DB record (cascades parts/questions/keys) while keeping original file
    (this.repo as unknown as { db: import('node:sqlite').DatabaseSync }).db
      .prepare('DELETE FROM examinations WHERE id = ?')
      .run(examId);

    const allAssetsToSave = [
      ...reparsed.assets.map((record) => ({ record })),
      ...audioAssets.map((record) => ({ record })),
    ];
    reparsed.assets = allAssetsToSave.map((a) => a.record);

    this.repo.saveConvertedExamination(reparsed, row.source_document, allAssetsToSave);
    return this.repo.getPreviewExamination(examId)!;
  }

  private async runExtractionAndParse(
    examId: string,
    format: SourceFormat,
    originalFilename: string,
    buffer: Buffer
  ): Promise<PreviewExamination> {
    const extractedDoc =
      format === 'pdf'
        ? await extractPdfDocument(buffer, originalFilename)
        : await extractDocxDocument(buffer, originalFilename);

    const savedAssets: Array<{ tempId: string; record: AssetRecord }> = [];
    for (const rawAsset of extractedDoc.assets) {
      const assetId = `ast_${crypto.randomUUID().slice(0, 12)}`;
      const storageLocation = this.storage.saveAsset(
        examId,
        assetId,
        rawAsset.filename,
        rawAsset.buffer
      );
      const record: AssetRecord = {
        id: assetId,
        examination_id: examId,
        asset_type: rawAsset.assetType,
        storage_location: storageLocation,
        original_filename: rawAsset.filename,
        mime_type: rawAsset.mimeType,
        size_bytes: rawAsset.buffer.length,
        page_number: rawAsset.pageNumber,
        url: `/api/assets/${assetId}`,
        metadata: {
          width: rawAsset.width,
          height: rawAsset.height,
          x: rawAsset.x,
          y: rawAsset.y,
          renderWidth: rawAsset.renderWidth,
          renderHeight: rawAsset.renderHeight,
        },
      };
      savedAssets.push({ tempId: rawAsset.tempId, record });
    }

    return parseCefrDocument(examId, extractedDoc, savedAssets);
  }
}
