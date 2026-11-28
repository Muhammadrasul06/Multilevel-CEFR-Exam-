export const SCHEMA_VERSION = '1.0.0' as const;

export type SourceFormat = 'pdf' | 'docx';
export type ExamStatus = 'processing' | 'preview' | 'incomplete' | 'approved' | 'failed';
export type SectionType = 'listening' | 'reading';
export type ExamMode = 'listening' | 'reading' | 'full_mock';
export type AttemptStatus = 'in_progress' | 'submitted' | 'expired';

export type QuestionType =
  | 'single_choice'
  | 'multiple_choice'
  | 'gap_fill'
  | 'matching'
  | 'map_labeling'
  | 'short_answer';

export type AssetType = 'image' | 'map' | 'diagram' | 'audio';

export type WarningCode =
  | 'missing_audio'
  | 'missing_answer_key'
  | 'orphan_answer_key'
  | 'duplicate_question_number'
  | 'unrecognized_question_type'
  | 'uncertain_answer_key'
  | 'ocr_used'
  | 'ocr_failed'
  | 'missing_content'
  | 'missing_image'
  | 'unidentified_question_number';

export interface ConversionWarning {
  id: string;
  code: WarningCode;
  severity: 'info' | 'warning' | 'error';
  section_type?: SectionType;
  part_id?: string;
  question_id?: string;
  question_number?: number;
  message: string;
  resolved?: boolean;
}

export interface QuestionOption {
  id: string; // e.g., 'A', 'B', 'C', 'D'
  text: string;
}

export interface AssetRecord {
  id: string;
  examination_id: string;
  asset_type: AssetType;
  storage_location: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  page_number?: number | null;
  url: string;
  metadata?: Record<string, unknown>;
}

export type PartDisplayMode = 'structured' | 'source_page_fallback';

export interface QuestionMetadata {
  word_limit?: string | null;
  max_selections?: number | null;
  matching_options?: QuestionOption[];
  shared_context?: string | null;
  source_page?: number | null;
  raw_snippet?: string | null;
  prompt_in_audio?: boolean;
  card_asset_id?: string | null;
  extract_title?: string | null;
}

export interface CandidateQuestionGroup {
  id: string;
  title?: string | null;
  instructions: string;
  question_type: QuestionType;
  cloze_title?: string | null;
  cloze_template?: string | null;
  matching_options?: QuestionOption[];
  question_ids: string[];
  prompt_in_audio?: boolean;
}

export interface CandidateQuestion {
  id: string;
  part_id: string;
  question_number: number;
  question_type: QuestionType;
  group_id?: string | null;
  group_instructions?: string | null;
  content: string;
  options: QuestionOption[];
  assets: AssetRecord[];
  metadata: QuestionMetadata;
  ordering: number;
}

export interface CandidatePart {
  id: string;
  section_id: string;
  title: string;
  instructions: string;
  passage_title?: string | null;
  passage_content?: string | null;
  cloze_title?: string | null;
  cloze_template?: string | null;
  display_mode?: PartDisplayMode;
  source_pages?: number[];
  question_groups?: CandidateQuestionGroup[];
  audio_asset_id?: string | null;
  audio_asset?: AssetRecord | null;
  assets: AssetRecord[];
  questions: CandidateQuestion[];
  ordering: number;
}

export interface SectionConfig {
  audio_max_plays?: number | null; // null = unlimited
  allow_audio_seek?: boolean;
  auto_submit_on_timeout?: boolean;
}

export interface CandidateSection {
  id: string;
  examination_id: string;
  section_type: SectionType;
  title: string;
  time_limit_seconds: number;
  ordering: number;
  config: SectionConfig;
  parts: CandidatePart[];
}

export interface ExamSettings {
  listening_time_limit_seconds: number;
  reading_time_limit_seconds: number;
  section_order: SectionType[];
  auto_submit_on_timeout: boolean;
  audio_max_plays: number | null;
  allow_audio_seek: boolean;
}

export interface CandidateExamination {
  id: string;
  title: string;
  source_format: SourceFormat;
  original_filename: string;
  schema_version: string;
  status: ExamStatus;
  settings: ExamSettings;
  created_at: string;
  approved_at: string | null;
  sections: CandidateSection[];
}

export interface ScoringConfig {
  case_sensitive?: boolean;
  strip_punctuation?: boolean;
  exact_set_match?: boolean;
  points?: number;
}

export interface AnswerKeyEntry {
  id: string;
  examination_id: string;
  question_id: string;
  question_number: number;
  section_type: SectionType;
  correct_answer: string | string[];
  accepted_alternatives: string[];
  scoring_config: ScoringConfig;
  confidence: 'high' | 'uncertain' | 'missing';
}

export interface PreviewExamination extends CandidateExamination {
  ocr_used: boolean;
  ocr_status: string | null;
  warnings: ConversionWarning[];
  assets: AssetRecord[];
  answer_keys: AnswerKeyEntry[];
}

export interface ExamLibrarySummary {
  id: string;
  title: string;
  source_format: SourceFormat;
  original_filename: string;
  status: ExamStatus;
  ocr_used: boolean;
  sections: SectionType[];
  listening_question_count: number;
  reading_question_count: number;
  total_question_count: number;
  has_listening_audio: boolean;
  warning_count: number;
  created_at: string;
  approved_at: string | null;
}

export interface CandidateResponsePayload {
  question_id: string;
  response: string | string[] | null;
  flagged: boolean;
}

export interface AttemptState {
  id: string;
  examination_id: string;
  mode: ExamMode;
  status: AttemptStatus;
  current_section: SectionType;
  started_at: string;
  section_started_at: string;
  submitted_at: string | null;
  time_limit_seconds: number;
  section_time_limits: Record<SectionType, number>;
  section_elapsed: Record<SectionType, number>;
  remaining_seconds: number;
  examination: CandidateExamination;
  responses: Record<string, CandidateResponsePayload>;
}

export interface QuestionResultDetail {
  question_id: string;
  question_number: number;
  section_type: SectionType;
  part_title: string;
  question_type: QuestionType;
  prompt: string;
  submitted_response: string | string[] | null;
  correct_answer: string | string[];
  accepted_alternatives: string[];
  status: 'correct' | 'incorrect' | 'unanswered';
  points_earned: number;
  points_possible: number;
}

export interface ExamResult {
  id: string;
  attempt_id: string;
  examination_id: string;
  examination_title: string;
  mode: ExamMode;
  started_at: string;
  submitted_at: string;
  listening_score: number | null;
  listening_total: number | null;
  reading_score: number | null;
  reading_total: number | null;
  overall_raw_score: number;
  overall_total: number;
  correct_count: number;
  incorrect_count: number;
  unanswered_count: number;
  details: QuestionResultDetail[];
}

export interface AttemptHistoryItem {
  id: string;
  examination_id: string;
  examination_title: string;
  mode: ExamMode;
  status: AttemptStatus;
  started_at: string;
  submitted_at: string | null;
  overall_raw_score: number | null;
  overall_total: number | null;
  listening_score: number | null;
  listening_total: number | null;
  reading_score: number | null;
  reading_total: number | null;
}

export interface AnswerKeyRecognitionItem {
  id: string;
  section_type: SectionType | 'unknown';
  question_number: number;
  correct_answer: string | string[];
  accepted_alternatives: string[];
  confidence: 'high' | 'uncertain';
  raw_text: string;
  matched_question_id: string | null;
  question_type: QuestionType | null;
  existing_answer: string | string[] | null;
  has_existing_answer: boolean;
  validation_warning: string | null;
  selected: boolean;
}

export interface AnswerKeyRecognitionPreview {
  items: AnswerKeyRecognitionItem[];
  warnings: string[];
  source_type: 'pdf' | 'image';
  recognition_method: 'pdf_text' | 'gemini_vision' | 'local_ocr';
}

export interface AnswerKeyBatchUpdateItem {
  question_id: string;
  correct_answer: string | string[];
  accepted_alternatives: string[];
  confidence?: 'high' | 'uncertain' | 'missing';
}

