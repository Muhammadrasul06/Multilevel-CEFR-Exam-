import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';

export function createDatabase(dbPath?: string): DatabaseSync {
  const resolvedPath = dbPath ?? path.join(process.cwd(), 'storage', 'saffron.db');
  if (resolvedPath !== ':memory:') {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  runMigrations(db);
  return db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS examinations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_document TEXT NOT NULL,
      source_format TEXT NOT NULL CHECK (source_format IN ('pdf', 'docx')),
      original_filename TEXT NOT NULL,
      schema_version TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('processing', 'preview', 'incomplete', 'approved', 'failed')),
      ocr_used INTEGER NOT NULL DEFAULT 0,
      ocr_status TEXT,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      settings_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      approved_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS examination_sections (
      id TEXT PRIMARY KEY,
      examination_id TEXT NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      section_type TEXT NOT NULL CHECK (section_type IN ('listening', 'reading')),
      title TEXT NOT NULL,
      time_limit_seconds INTEGER NOT NULL,
      ordering INTEGER NOT NULL,
      config_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_sections_exam ON examination_sections(examination_id, ordering);

    CREATE TABLE IF NOT EXISTS parts (
      id TEXT PRIMARY KEY,
      section_id TEXT NOT NULL REFERENCES examination_sections(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      instructions TEXT NOT NULL DEFAULT '',
      passage_title TEXT,
      passage_content TEXT,
      audio_asset_id TEXT,
      ordering INTEGER NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_parts_section ON parts(section_id, ordering);

    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      part_id TEXT NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
      question_number INTEGER NOT NULL,
      question_type TEXT NOT NULL CHECK (question_type IN ('single_choice', 'multiple_choice', 'gap_fill', 'matching', 'map_labeling', 'short_answer')),
      group_id TEXT,
      group_instructions TEXT,
      content TEXT NOT NULL DEFAULT '',
      options_json TEXT NOT NULL DEFAULT '[]',
      assets_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      ordering INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_questions_part ON questions(part_id, ordering);
    CREATE INDEX IF NOT EXISTS idx_questions_number ON questions(part_id, question_number);

    CREATE TABLE IF NOT EXISTS answer_keys (
      id TEXT PRIMARY KEY,
      examination_id TEXT NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL UNIQUE REFERENCES questions(id) ON DELETE CASCADE,
      question_number INTEGER NOT NULL,
      section_type TEXT NOT NULL CHECK (section_type IN ('listening', 'reading')),
      correct_answer_json TEXT NOT NULL,
      accepted_alternatives_json TEXT NOT NULL DEFAULT '[]',
      scoring_config_json TEXT NOT NULL DEFAULT '{}',
      confidence TEXT NOT NULL DEFAULT 'high' CHECK (confidence IN ('high', 'uncertain', 'missing'))
    );
    CREATE INDEX IF NOT EXISTS idx_answer_keys_exam ON answer_keys(examination_id, section_type, question_number);

    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      examination_id TEXT NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      asset_type TEXT NOT NULL CHECK (asset_type IN ('image', 'map', 'diagram', 'audio')),
      storage_location TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      page_number INTEGER,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_assets_exam ON assets(examination_id);

    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      examination_id TEXT NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      mode TEXT NOT NULL CHECK (mode IN ('listening', 'reading', 'full_mock')),
      status TEXT NOT NULL CHECK (status IN ('in_progress', 'submitted', 'expired')),
      current_section TEXT NOT NULL CHECK (current_section IN ('listening', 'reading')),
      started_at TEXT NOT NULL,
      section_started_at TEXT NOT NULL,
      submitted_at TEXT,
      time_limit_seconds INTEGER NOT NULL,
      section_time_limits_json TEXT NOT NULL,
      section_elapsed_json TEXT NOT NULL DEFAULT '{"listening":0,"reading":0}'
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_exam ON attempts(examination_id, started_at);

    CREATE TABLE IF NOT EXISTS candidate_responses (
      id TEXT PRIMARY KEY,
      attempt_id TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
      response_json TEXT NOT NULL,
      flagged INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE (attempt_id, question_id)
    );
    CREATE INDEX IF NOT EXISTS idx_responses_attempt ON candidate_responses(attempt_id);

    CREATE TABLE IF NOT EXISTS results (
      id TEXT PRIMARY KEY,
      attempt_id TEXT NOT NULL UNIQUE REFERENCES attempts(id) ON DELETE CASCADE,
      examination_id TEXT NOT NULL REFERENCES examinations(id) ON DELETE CASCADE,
      listening_score INTEGER,
      listening_total INTEGER,
      reading_score INTEGER,
      reading_total INTEGER,
      overall_raw_score INTEGER NOT NULL,
      overall_total INTEGER NOT NULL,
      correct_count INTEGER NOT NULL,
      incorrect_count INTEGER NOT NULL,
      unanswered_count INTEGER NOT NULL,
      details_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_results_exam ON results(examination_id, created_at);
  `);

  const existing = db.prepare('SELECT version FROM schema_migrations WHERE version = 1').get();
  if (!existing) {
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)').run(
      new Date().toISOString()
    );
  }

  const v2 = db.prepare('SELECT version FROM schema_migrations WHERE version = 2').get();
  if (!v2) {
    const partCols = db.prepare('PRAGMA table_info(parts)').all() as Array<{ name: string }>;
    if (!partCols.some((c) => c.name === 'display_mode')) {
      db.exec(`ALTER TABLE parts ADD COLUMN display_mode TEXT NOT NULL DEFAULT 'structured';`);
    }
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)').run(
      new Date().toISOString()
    );
  }
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error
    }
    throw err;
  }
}
