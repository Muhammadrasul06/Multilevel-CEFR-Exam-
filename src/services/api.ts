import type {
  AnswerKeyBatchUpdateItem,
  AnswerKeyRecognitionPreview,
  AttemptHistoryItem,
  AttemptState,
  CandidateExamination,
  CandidateResponsePayload,
  ExamLibrarySummary,
  ExamMode,
  ExamResult,
  ExamSettings,
  PreviewExamination,
  QuestionOption,
  QuestionType,
  SectionType,
} from '../../shared/types.ts';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    let errMsg =
      (data && typeof data === 'object' && 'error' in data && String(data.error)) || '';
    if (!errMsg) {
      if (res.status === 413) {
        errMsg = 'File exceeds server request size limit (413).';
      } else {
        const text = await res.text().catch(() => '');
        const cleanText = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        errMsg = cleanText ? `${cleanText.slice(0, 160)} (${res.status})` : `Request failed (${res.status})`;
      }
    }
    throw new Error(errMsg);
  }
  return data as T;
}

export const saffronApi = {
  // Library & Conversions
  async getLibrary(): Promise<ExamLibrarySummary[]> {
    const data = await requestJson<{ exams: ExamLibrarySummary[] }>('/api/exams');
    return data.exams;
  },

  async getPendingConversions(): Promise<ExamLibrarySummary[]> {
    const data = await requestJson<{ conversions: ExamLibrarySummary[] }>('/api/conversions');
    return data.conversions;
  },

  async uploadDocument(file: File): Promise<PreviewExamination> {
    const form = new FormData();
    form.append('file', file);
    return requestJson<PreviewExamination>('/api/conversions/upload', {
      method: 'POST',
      body: form,
    });
  },

  async getConversionPreview(examId: string): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(`/api/conversions/${encodeURIComponent(examId)}`);
  },

  async reprocessConversion(examId: string): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/reprocess`,
      { method: 'POST' }
    );
  },

  async updateConversionMetadata(
    examId: string,
    patch: { title?: string; settings?: Partial<ExamSettings> }
  ): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/metadata`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    );
  },

  async updatePart(
    examId: string,
    partId: string,
    patch: {
      title?: string;
      instructions?: string;
      passage_title?: string | null;
      passage_content?: string | null;
      audio_asset_id?: string | null;
    }
  ): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/parts/${encodeURIComponent(partId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    );
  },

  async updateQuestionAndKey(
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
  ): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/questions/${encodeURIComponent(questionId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    );
  },

  async uploadAudio(
    examId: string,
    file: File,
    partId?: string,
    onProgress?: (percent: number) => void
  ): Promise<PreviewExamination> {
    if (file.size === 0) {
      throw new Error('The selected audio file is empty (0 bytes).');
    }

    const DIRECT_LIMIT = 8 * 1024 * 1024;
    if (file.size <= DIRECT_LIMIT) {
      onProgress?.(20);
      const form = new FormData();
      form.append('file', file);
      if (partId) form.append('part_id', partId);
      const result = await requestJson<PreviewExamination>(
        `/api/conversions/${encodeURIComponent(examId)}/audio`,
        { method: 'POST', body: form }
      );
      onProgress?.(100);
      return result;
    }

    // Chunked upload for large audio files (> 8 MB) so Cloud Run 32 MiB proxy limits never reject uploads
    const CHUNK_SIZE = 4 * 1024 * 1024;
    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    onProgress?.(5);

    const { uploadId, chunkSize } = await requestJson<{ uploadId: string; chunkSize: number }>(
      `/api/conversions/${encodeURIComponent(examId)}/audio/init`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          totalBytes: file.size,
          totalChunks,
          partId,
        }),
      }
    );

    const effectiveChunkSize = chunkSize || CHUNK_SIZE;
    const finalTotalChunks = Math.ceil(file.size / effectiveChunkSize);

    for (let idx = 0; idx < finalTotalChunks; idx++) {
      const start = idx * effectiveChunkSize;
      const end = Math.min(file.size, start + effectiveChunkSize);
      const slice = file.slice(start, end);

      await requestJson<{ receivedIndex: number; bytes: number }>(
        `/api/conversions/${encodeURIComponent(examId)}/audio/chunk/${encodeURIComponent(uploadId)}?index=${idx}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: slice,
        }
      );

      onProgress?.(Math.min(95, Math.round(((idx + 1) / finalTotalChunks) * 90) + 5));
    }

    const preview = await requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/audio/complete/${encodeURIComponent(uploadId)}`,
      { method: 'POST' }
    );
    onProgress?.(100);
    return preview;
  },

  async recognizeAnswerKeys(
    examId: string,
    file: File
  ): Promise<AnswerKeyRecognitionPreview> {
    if (file.size === 0) {
      throw new Error('The selected answer sheet file is empty (0 bytes).');
    }
    const form = new FormData();
    form.append('file', file);
    return requestJson<AnswerKeyRecognitionPreview>(
      `/api/conversions/${encodeURIComponent(examId)}/answer-keys/recognize`,
      { method: 'POST', body: form }
    );
  },

  async applyAnswerKeys(
    examId: string,
    entries: AnswerKeyBatchUpdateItem[]
  ): Promise<PreviewExamination> {
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/answer-keys/apply`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      }
    );
  },

  async uploadImageAsset(examId: string, file: File, partId?: string): Promise<PreviewExamination> {
    const form = new FormData();
    form.append('file', file);
    if (partId) form.append('part_id', partId);
    return requestJson<PreviewExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/images`,
      { method: 'POST', body: form }
    );
  },

  async approveConversion(examId: string): Promise<CandidateExamination> {
    return requestJson<CandidateExamination>(
      `/api/conversions/${encodeURIComponent(examId)}/approve`,
      { method: 'POST' }
    );
  },

  async deleteConversion(examId: string): Promise<void> {
    await requestJson(`/api/conversions/${encodeURIComponent(examId)}`, { method: 'DELETE' });
  },

  async getCandidateExam(examId: string): Promise<CandidateExamination> {
    return requestJson<CandidateExamination>(`/api/exams/${encodeURIComponent(examId)}/candidate`);
  },

  async deleteExam(examId: string): Promise<void> {
    await requestJson(`/api/exams/${encodeURIComponent(examId)}`, { method: 'DELETE' });
  },

  // Attempts & Scoring
  async getAttemptHistory(): Promise<AttemptHistoryItem[]> {
    const data = await requestJson<{ attempts: AttemptHistoryItem[] }>('/api/attempts');
    return data.attempts;
  },

  async startAttempt(examinationId: string, mode: ExamMode): Promise<AttemptState> {
    return requestJson<AttemptState>('/api/attempts/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ examination_id: examinationId, mode }),
    });
  },

  async getAttemptState(attemptId: string): Promise<AttemptState> {
    return requestJson<AttemptState>(`/api/attempts/${encodeURIComponent(attemptId)}`);
  },

  async saveResponse(
    attemptId: string,
    questionId: string,
    response: string | string[] | null,
    flagged: boolean
  ): Promise<CandidateResponsePayload> {
    return requestJson<CandidateResponsePayload>(
      `/api/attempts/${encodeURIComponent(attemptId)}/responses`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question_id: questionId, response, flagged }),
      }
    );
  },

  async switchSection(attemptId: string, section: SectionType): Promise<AttemptState> {
    return requestJson<AttemptState>(
      `/api/attempts/${encodeURIComponent(attemptId)}/switch-section`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ section }),
      }
    );
  },

  async submitAttempt(attemptId: string): Promise<ExamResult> {
    return requestJson<ExamResult>(
      `/api/attempts/${encodeURIComponent(attemptId)}/submit`,
      { method: 'POST' }
    );
  },

  async getResult(attemptId: string): Promise<ExamResult> {
    return requestJson<ExamResult>(`/api/attempts/${encodeURIComponent(attemptId)}/result`);
  },
};
