import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export interface StorageConfig {
  rootDir: string;
}

export class LocalStorageService {
  readonly rootDir: string;
  readonly originalsDir: string;
  readonly assetsDir: string;
  readonly examinationsDir: string;
  readonly temporaryDir: string;

  constructor(config?: Partial<StorageConfig>) {
    this.rootDir = path.resolve(config?.rootDir ?? path.join(process.cwd(), 'storage'));
    this.originalsDir = path.join(this.rootDir, 'originals');
    this.assetsDir = path.join(this.rootDir, 'extracted_assets');
    this.examinationsDir = path.join(this.rootDir, 'examinations');
    this.temporaryDir = path.join(this.rootDir, 'temporary');
    this.ensureDirectories();
  }

  ensureDirectories(): void {
    for (const dir of [
      this.rootDir,
      this.originalsDir,
      this.assetsDir,
      this.examinationsDir,
      this.temporaryDir,
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  sanitizeExtension(filename: string, fallback = ''): string {
    const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
    return ext || fallback;
  }

  sanitizeFilename(filename: string): string {
    const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
    return base.slice(0, 120) || 'document';
  }

  resolveSafePath(baseDir: string, relativePath: string): string {
    const resolvedBase = path.resolve(baseDir);
    const resolvedTarget = path.resolve(resolvedBase, relativePath);
    if (!resolvedTarget.startsWith(resolvedBase + path.sep) && resolvedTarget !== resolvedBase) {
      throw new Error('Invalid storage path: path traversal blocked');
    }
    return resolvedTarget;
  }

  saveOriginal(examId: string, originalFilename: string, buffer: Buffer): string {
    const ext = this.sanitizeExtension(originalFilename);
    const safeName = `${examId}_${crypto.randomUUID().slice(0, 8)}${ext}`;
    const targetPath = this.resolveSafePath(this.originalsDir, safeName);
    fs.writeFileSync(targetPath, buffer);
    return safeName;
  }

  saveAsset(examId: string, assetId: string, originalFilename: string, buffer: Buffer): string {
    const examAssetDir = this.resolveSafePath(this.assetsDir, this.sanitizeFilename(examId));
    fs.mkdirSync(examAssetDir, { recursive: true });
    const ext = this.sanitizeExtension(originalFilename, '.bin');
    const fileName = `${assetId}${ext}`;
    const targetPath = this.resolveSafePath(examAssetDir, fileName);
    fs.writeFileSync(targetPath, buffer);
    return path.join(this.sanitizeFilename(examId), fileName);
  }

  getAssetPath(storageLocation: string): string {
    return this.resolveSafePath(this.assetsDir, storageLocation);
  }

  getOriginalPath(storageLocation: string): string {
    return this.resolveSafePath(this.originalsDir, storageLocation);
  }

  saveExaminationSnapshot(examId: string, snapshot: unknown): string {
    const fileName = `${this.sanitizeFilename(examId)}.json`;
    const targetPath = this.resolveSafePath(this.examinationsDir, fileName);
    fs.writeFileSync(targetPath, JSON.stringify(snapshot, null, 2), 'utf-8');
    return fileName;
  }

  deleteExaminationFiles(examId: string, originalStorageLocation?: string | null): void {
    if (originalStorageLocation) {
      try {
        const origPath = this.getOriginalPath(originalStorageLocation);
        if (fs.existsSync(origPath)) fs.unlinkSync(origPath);
      } catch {
        // Ignore missing file on cleanup
      }
    }
    try {
      const assetDir = this.resolveSafePath(this.assetsDir, this.sanitizeFilename(examId));
      if (fs.existsSync(assetDir)) {
        fs.rmSync(assetDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup error
    }
    try {
      const snapPath = this.resolveSafePath(
        this.examinationsDir,
        `${this.sanitizeFilename(examId)}.json`
      );
      if (fs.existsSync(snapPath)) fs.unlinkSync(snapPath);
    } catch {
      // Ignore cleanup error
    }
  }

  private getSafeTempUploadDir(uploadId: string): string {
    const cleanId = uploadId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId || cleanId !== uploadId) {
      throw new Error('Invalid upload identifier');
    }
    return this.resolveSafePath(this.temporaryDir, cleanId);
  }

  initTempUpload(
    uploadId: string,
    meta: {
      examId: string;
      originalFilename: string;
      mimeType: string;
      totalBytes: number;
      totalChunks: number;
      targetPartId?: string;
    }
  ): void {
    const dir = this.getSafeTempUploadDir(uploadId);
    fs.mkdirSync(dir, { recursive: true });
    const metaPath = this.resolveSafePath(dir, 'meta.json');
    fs.writeFileSync(metaPath, JSON.stringify({ ...meta, createdAt: new Date().toISOString() }), 'utf-8');
  }

  getTempUploadMeta(uploadId: string): {
    examId: string;
    originalFilename: string;
    mimeType: string;
    totalBytes: number;
    totalChunks: number;
    targetPartId?: string;
    createdAt: string;
  } | null {
    try {
      const dir = this.getSafeTempUploadDir(uploadId);
      const metaPath = this.resolveSafePath(dir, 'meta.json');
      if (!fs.existsSync(metaPath)) return null;
      return JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    } catch {
      return null;
    }
  }

  saveTempChunk(uploadId: string, index: number, chunk: Buffer): void {
    if (!Number.isInteger(index) || index < 0) {
      throw new Error('Invalid chunk index');
    }
    const dir = this.getSafeTempUploadDir(uploadId);
    if (!fs.existsSync(dir)) {
      throw new Error('Upload session not found or expired');
    }
    const chunkPath = this.resolveSafePath(dir, `chunk_${index}.part`);
    fs.writeFileSync(chunkPath, chunk);
  }

  finalizeTempUploadAsset(
    uploadId: string,
    examId: string,
    assetId: string,
    originalFilename: string,
    totalChunks: number,
    fallbackExt = '.bin'
  ): { storageLocation: string; sizeBytes: number } {
    const dir = this.getSafeTempUploadDir(uploadId);
    const examAssetDir = this.resolveSafePath(this.assetsDir, this.sanitizeFilename(examId));
    fs.mkdirSync(examAssetDir, { recursive: true });
    const ext = this.sanitizeExtension(originalFilename, fallbackExt);
    const fileName = `${assetId}${ext}`;
    const targetPath = this.resolveSafePath(examAssetDir, fileName);

    let totalWritten = 0;
    const fd = fs.openSync(targetPath, 'w');
    try {
      for (let i = 0; i < totalChunks; i++) {
        const chunkPath = this.resolveSafePath(dir, `chunk_${i}.part`);
        if (!fs.existsSync(chunkPath)) {
          throw new Error(`Missing audio chunk ${i + 1} of ${totalChunks}. Please retry the upload.`);
        }
        const buf = fs.readFileSync(chunkPath);
        fs.writeSync(fd, buf, 0, buf.length);
        totalWritten += buf.length;
      }
    } catch (err) {
      fs.closeSync(fd);
      if (fs.existsSync(targetPath)) {
        try {
          fs.unlinkSync(targetPath);
        } catch {
          // Ignore cleanup
        }
      }
      throw err;
    }
    fs.closeSync(fd);

    if (totalWritten === 0) {
      if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath);
      throw new Error('Reassembled audio file is empty (0 bytes).');
    }

    this.cleanupTempUpload(uploadId);
    return {
      storageLocation: path.join(this.sanitizeFilename(examId), fileName),
      sizeBytes: totalWritten,
    };
  }

  cleanupTempUpload(uploadId: string): void {
    try {
      const dir = this.getSafeTempUploadDir(uploadId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

