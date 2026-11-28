import { useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Loader2,
  X,
} from 'lucide-react';
import { saffronApi } from '../services/api.ts';
import type {
  AnswerKeyBatchUpdateItem,
  AnswerKeyRecognitionItem,
  AnswerKeyRecognitionPreview,
  CandidateQuestion,
  PreviewExamination,
  SectionType,
} from '../../shared/types.ts';

interface AnswerKeyImportPanelProps {
  preview: PreviewExamination;
  busy: boolean;
  onApplied: (updated: PreviewExamination, savedCount: number) => void;
}

function findQuestionAndExistingKey(
  preview: PreviewExamination,
  sectionType: SectionType | 'unknown',
  questionNumber: number
): {
  question: CandidateQuestion | null;
  existingAnswer: string | string[] | null;
  hasExisting: boolean;
} {
  if (sectionType !== 'listening' && sectionType !== 'reading') {
    return { question: null, existingAnswer: null, hasExisting: false };
  }
  const section = preview.sections.find((s) => s.section_type === sectionType);
  const question =
    section?.parts
      .flatMap((p) => p.questions)
      .find((q) => q.question_number === questionNumber) ?? null;

  if (!question) {
    return { question: null, existingAnswer: null, hasExisting: false };
  }

  const existingKey = preview.answer_keys.find((k) => k.question_id === question.id);
  const hasExisting = Boolean(
    existingKey &&
      existingKey.confidence !== 'missing' &&
      (Array.isArray(existingKey.correct_answer)
        ? existingKey.correct_answer.some((v) => String(v).trim().length > 0)
        : String(existingKey.correct_answer).trim().length > 0)
  );

  return {
    question,
    existingAnswer: hasExisting && existingKey ? existingKey.correct_answer : null,
    hasExisting,
  };
}

function formatAnswerDisplay(ans: string | string[] | null): string {
  if (ans === null || ans === undefined) return '';
  return Array.isArray(ans) ? ans.join(', ') : ans;
}

export function AnswerKeyImportPanel({
  preview,
  busy,
  onApplied,
}: AnswerKeyImportPanelProps) {
  const [recognizing, setRecognizing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [staged, setStaged] = useState<AnswerKeyRecognitionPreview | null>(null);
  const [items, setItems] = useState<AnswerKeyRecognitionItem[]>([]);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    if (file.size === 0) {
      setImportError('The selected answer sheet file is empty (0 bytes).');
      return;
    }

    const lower = file.name.toLowerCase();
    const validExt =
      lower.endsWith('.pdf') ||
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg');
    const validMime =
      file.type === 'application/pdf' ||
      file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      file.type === 'image/jpg';

    if (!validExt && !validMime) {
      setImportError('Unsupported file format. Please select a PDF, JPG/JPEG, or PNG answer sheet.');
      return;
    }

    setRecognizing(true);
    try {
      const result = await saffronApi.recognizeAnswerKeys(preview.id, file);
      setStaged(result);
      setItems(result.items);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to recognize answer keys.');
    } finally {
      setRecognizing(false);
    }
  }

  function updateItem(id: string, updater: (item: AnswerKeyRecognitionItem) => AnswerKeyRecognitionItem) {
    setItems((prev) => prev.map((it) => (it.id === id ? updater(it) : it)));
  }

  function handleSectionChange(id: string, nextSec: SectionType | 'unknown') {
    updateItem(id, (it) => {
      const lookup = findQuestionAndExistingKey(preview, nextSec, it.question_number);
      return {
        ...it,
        section_type: nextSec,
        matched_question_id: lookup.question?.id ?? null,
        question_type: lookup.question?.question_type ?? null,
        existing_answer: lookup.existingAnswer,
        has_existing_answer: lookup.hasExisting,
        validation_warning: lookup.question
          ? null
          : nextSec === 'unknown'
          ? 'Select Listening or Reading before saving.'
          : `No Q${it.question_number} found in ${nextSec}.`,
        selected: lookup.question && !lookup.hasExisting ? it.selected : false,
      };
    });
  }

  function hasNonEmptyAnswer(item: AnswerKeyRecognitionItem): boolean {
    return Array.isArray(item.correct_answer)
      ? item.correct_answer.some((v) => String(v).trim().length > 0)
      : String(item.correct_answer).trim().length > 0;
  }

  function selectAllNewValid() {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        selected: Boolean(
          it.matched_question_id &&
            !it.has_existing_answer &&
            hasNonEmptyAnswer(it) &&
            it.confidence === 'high' &&
            !it.validation_warning
        ),
      }))
    );
  }

  function includeUncertain() {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        selected:
          it.selected ||
          Boolean(it.matched_question_id && !it.has_existing_answer && hasNonEmptyAnswer(it)),
      }))
    );
  }

  function includeOverwrites() {
    setItems((prev) =>
      prev.map((it) => ({
        ...it,
        selected: Boolean(it.matched_question_id && hasNonEmptyAnswer(it)),
      }))
    );
  }

  function unselectAll() {
    setItems((prev) => prev.map((it) => ({ ...it, selected: false })));
  }

  async function handleConfirmApply() {
    const selectedItems = items.filter((it) => it.selected && it.matched_question_id);
    if (selectedItems.length === 0) {
      setImportError('Select at least one matched answer entry to save.');
      return;
    }

    setImportError(null);
    setSaving(true);
    try {
      const payload: AnswerKeyBatchUpdateItem[] = selectedItems.map((it) => {
        const raw = formatAnswerDisplay(it.correct_answer);
        const correctVal =
          it.question_type === 'multiple_choice'
            ? raw
                .split(/[,;&]+/)
                .map((s) => s.trim().toUpperCase())
                .filter(Boolean)
            : raw.trim();

        return {
          question_id: it.matched_question_id!,
          correct_answer: correctVal,
          accepted_alternatives: it.accepted_alternatives,
          confidence: it.confidence === 'uncertain' ? 'uncertain' : 'high',
        };
      });

      const updated = await saffronApi.applyAnswerKeys(preview.id, payload);
      setStaged(null);
      setItems([]);
      onApplied(updated, payload.length);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to save recognized answer keys.');
    } finally {
      setSaving(false);
    }
  }

  const selectedCount = items.filter((it) => it.selected && it.matched_question_id).length;
  const overwriteCount = items.filter(
    (it) => it.selected && it.matched_question_id && it.has_existing_answer
  ).length;

  const methodLabel =
    staged?.recognition_method === 'gemini_vision'
      ? 'AI Vision Recognition'
      : staged?.recognition_method === 'local_ocr'
      ? 'Local OCR'
      : 'PDF Text Extraction';

  return (
    <div className="mt-4 mb-6 p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Import Answer Key from PDF or Image
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Upload a printed or handwritten answer sheet (.pdf, .jpg, .png). Recognized answers
            appear below for review before saving and never overwrite existing keys unless checked.
          </p>
        </div>

        <label
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg shrink-0 ${
            busy || recognizing || saving
              ? 'bg-slate-400 cursor-not-allowed'
              : 'bg-blue-800 hover:bg-blue-900 cursor-pointer'
          }`}
        >
          {recognizing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <FileUp className="w-4 h-4" />
          )}
          {recognizing ? 'Recognizing Answer Sheet...' : 'Upload Answer Sheet (PDF / JPG / PNG)'}
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            disabled={busy || recognizing || saving}
            onChange={handleFileSelect}
            className="sr-only"
          />
        </label>
      </div>

      {importError && (
        <div
          role="alert"
          className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
          <span>{importError}</span>
        </div>
      )}

      {staged && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">
                  Review Recognized Answers ({items.length} detected)
                </span>
                <span className="px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-700 rounded">
                  {methodLabel}
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  Listening:{' '}
                  {items.filter((i) => i.section_type === 'listening' && i.matched_question_id).length} ·
                  Reading:{' '}
                  {items.filter((i) => i.section_type === 'reading' && i.matched_question_id).length}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                Edit any answer, resolve section assignments, or uncheck uncertain rows before
                saving.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={selectAllNewValid}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Select New Valid
              </button>
              {items.some((i) => i.confidence === 'uncertain' && i.matched_question_id) && (
                <button
                  type="button"
                  onClick={includeUncertain}
                  className="px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg cursor-pointer"
                >
                  Include Uncertain
                </button>
              )}
              <button
                type="button"
                onClick={includeOverwrites}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Include Overwrites
              </button>
              <button
                type="button"
                onClick={unselectAll}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                Clear Selection
              </button>
              <button
                type="button"
                onClick={() => {
                  setStaged(null);
                  setItems([]);
                  setImportError(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Discard
              </button>
            </div>
          </div>

          {staged.warnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-1 text-xs text-amber-900">
              {staged.warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {items.length === 0 ? (
            <p className="text-xs text-slate-600 py-4 text-center">
              No answer entries were detected in this file.
            </p>
          ) : (
            <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-200 rounded-lg">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 sticky top-0 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="py-2 px-3 font-medium w-10">Save</th>
                    <th className="py-2 px-3 font-medium">Section</th>
                    <th className="py-2 px-3 font-medium">Q#</th>
                    <th className="py-2 px-3 font-medium">Recognized Answer</th>
                    <th className="py-2 px-3 font-medium">Alternatives (/)</th>
                    <th className="py-2 px-3 font-medium">Existing Key</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => {
                    const disabledCheck = !item.matched_question_id;
                    return (
                      <tr
                        key={item.id}
                        className={
                          item.selected
                            ? 'bg-blue-50/40'
                            : item.validation_warning || item.confidence === 'uncertain'
                            ? 'bg-amber-50/30'
                            : ''
                        }
                      >
                        <td className="py-2 px-3">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            disabled={disabledCheck}
                            onChange={(e) =>
                              updateItem(item.id, (cur) => ({ ...cur, selected: e.target.checked }))
                            }
                            aria-label={`Accept Q${item.question_number}`}
                            className="w-4 h-4 rounded border-slate-300 cursor-pointer disabled:opacity-40"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <select
                            value={item.section_type}
                            onChange={(e) =>
                              handleSectionChange(
                                item.id,
                                e.target.value as SectionType | 'unknown'
                              )
                            }
                            aria-label={`Section for Q${item.question_number}`}
                            className="px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                          >
                            <option value="listening">Listening</option>
                            <option value="reading">Reading</option>
                            <option value="unknown">Unknown</option>
                          </select>
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums font-semibold text-slate-900">
                          {item.question_number}
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={formatAnswerDisplay(item.correct_answer)}
                            placeholder="(empty)"
                            onChange={(e) => {
                              const val = e.target.value;
                              updateItem(item.id, (cur) => ({
                                ...cur,
                                correct_answer: val,
                                confidence: val.trim() ? 'high' : 'uncertain',
                              }));
                            }}
                            aria-label={`Recognized answer for Q${item.question_number}`}
                            className="w-36 sm:w-44 px-2 py-1 border border-slate-300 rounded text-xs font-medium text-slate-900"
                          />
                        </td>
                        <td className="py-2 px-3">
                          <input
                            type="text"
                            value={item.accepted_alternatives.join(' / ')}
                            placeholder="—"
                            onChange={(e) => {
                              const alts = e.target.value
                                .split('/')
                                .map((s) => s.trim())
                                .filter(Boolean);
                              updateItem(item.id, (cur) => ({
                                ...cur,
                                accepted_alternatives: alts,
                              }));
                            }}
                            aria-label={`Alternative answers for Q${item.question_number}`}
                            className="w-32 px-2 py-1 border border-slate-300 rounded text-xs text-slate-700"
                          />
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {item.has_existing_answer ? (
                            <span className="font-medium text-slate-800">
                              {formatAnswerDisplay(item.existing_answer)}
                            </span>
                          ) : (
                            <span className="text-slate-400">None</span>
                          )}
                        </td>
                        <td className="py-2 px-3 max-w-xs">
                          {item.validation_warning ? (
                            <span className="text-amber-800 font-medium">
                              {item.validation_warning}
                            </span>
                          ) : item.confidence === 'uncertain' ? (
                            <span className="text-amber-700 font-medium">Uncertain — review</span>
                          ) : item.has_existing_answer ? (
                            <span className="text-slate-600">
                              Existing preserved unless checked
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-medium">Ready</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {items.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
              <div className="text-xs text-slate-600">
                <strong>{selectedCount}</strong> answer{selectedCount === 1 ? '' : 's'} selected to
                save
                {overwriteCount > 0 ? ` (${overwriteCount} replacing existing keys)` : ''}.
              </div>
              <button
                type="button"
                disabled={saving || busy || selectedCount === 0}
                onClick={handleConfirmApply}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {saving ? 'Saving Answers...' : `Confirm & Save ${selectedCount} Answer${selectedCount === 1 ? '' : 's'}`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
