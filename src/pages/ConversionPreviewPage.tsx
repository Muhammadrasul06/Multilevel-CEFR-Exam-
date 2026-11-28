import { useEffect, useState, type ChangeEvent } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Trash2,
  KeyRound,
  Volume2,
  Image as ImageIcon,
  Settings2,
  Save,
} from 'lucide-react';
import { TopBar } from '../components/TopBar.tsx';
import { Modal } from '../components/Modal.tsx';
import { AnswerKeyImportPanel } from '../components/AnswerKeyImportPanel.tsx';
import { saffronApi } from '../services/api.ts';
import type {
  AnswerKeyEntry,
  CandidatePart,
  CandidateQuestion,
  PreviewExamination,
  QuestionType,
} from '../../shared/types.ts';

type PreviewTab = 'structure' | 'answer_keys' | 'media' | 'warnings' | 'settings';

const QUESTION_TYPES: Array<{ value: QuestionType; label: string }> = [
  { value: 'single_choice', label: 'Single Choice' },
  { value: 'multiple_choice', label: 'Multiple Choice' },
  { value: 'gap_fill', label: 'Gap Fill' },
  { value: 'matching', label: 'Matching' },
  { value: 'map_labeling', label: 'Map Labeling' },
  { value: 'short_answer', label: 'Short Answer' },
];

export function ConversionPreviewPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();

  const [preview, setPreview] = useState<PreviewExamination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PreviewTab>('structure');
  const [busy, setBusy] = useState(false);
  const [audioUploadProgress, setAudioUploadProgress] = useState<number | null>(null);
  const [audioUploadError, setAudioUploadError] = useState<string | null>(null);

  const [titleDraft, setTitleDraft] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<{
    q: CandidateQuestion;
    key?: AnswerKeyEntry;
  } | null>(null);
  const [editingPart, setEditingPart] = useState<CandidatePart | null>(null);

  async function loadPreview() {
    if (!examId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await saffronApi.getConversionPreview(examId);
      setPreview(data);
      setTitleDraft(data.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversion preview');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPreview();
  }, [examId]);

  async function handleSaveTitle() {
    if (!preview || !titleDraft.trim()) return;
    setBusy(true);
    try {
      const updated = await saffronApi.updateConversionMetadata(preview.id, {
        title: titleDraft.trim(),
      });
      setPreview(updated);
      setNotice('Examination title saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update title');
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      await saffronApi.approveConversion(preview.id);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed');
      setBusy(false);
    }
  }

  async function handleReprocess() {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await saffronApi.reprocessConversion(preview.id);
      setPreview(updated);
      setTitleDraft(updated.title);
      setNotice('Original document reprocessed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reprocessing failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!preview) return;
    setBusy(true);
    try {
      await saffronApi.deleteConversion(preview.id);
      navigate('/upload');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
      setBusy(false);
    }
  }

  async function handleAudioUpload(e: ChangeEvent<HTMLInputElement>, partId?: string) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!preview || !file) return;

    setError(null);
    setNotice(null);
    setAudioUploadError(null);

    if (file.size === 0) {
      const msg = 'The selected audio file is empty (0 bytes).';
      setAudioUploadError(msg);
      setError(msg);
      return;
    }

    if (file.size > 150 * 1024 * 1024) {
      const msg = 'Audio file exceeds the 150 MB maximum upload size.';
      setAudioUploadError(msg);
      setError(msg);
      return;
    }

    setBusy(true);
    setAudioUploadProgress(5);
    try {
      const updated = await saffronApi.uploadAudio(preview.id, file, partId, (pct) => {
        setAudioUploadProgress(pct);
      });
      setPreview(updated);
      setNotice(`Audio file "${file.name}" uploaded and attached successfully.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Audio upload failed';
      setAudioUploadError(msg);
      setError(msg);
    } finally {
      setBusy(false);
      setAudioUploadProgress(null);
    }
  }

  async function handleImageUpload(e: ChangeEvent<HTMLInputElement>, partId?: string) {
    if (!preview || !e.target.files?.[0]) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await saffronApi.uploadImageAsset(preview.id, e.target.files[0], partId);
      setPreview(updated);
      setNotice('Image asset attached to part.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <TopBar />
        <div className="max-w-7xl mx-auto px-6 py-12 text-sm text-slate-600">
          Loading conversion preview...
        </div>
      </div>
    );
  }

  if (!preview) {
    return (
      <div className="min-h-screen bg-slate-50">
        <TopBar />
        <div className="max-w-4xl mx-auto px-6 py-12">
          <p className="text-sm text-red-700">{error || 'Conversion not found.'}</p>
          <Link to="/upload" className="mt-4 inline-block text-sm text-blue-800 underline">
            Back to Upload
          </Link>
        </div>
      </div>
    );
  }

  const keyByQId = new Map(preview.answer_keys.map((k) => [k.question_id, k]));
  const totalQuestions = preview.sections.reduce(
    (sum, s) => sum + s.parts.reduce((ps, p) => ps + p.questions.length, 0),
    0
  );
  const activeWarnings = preview.warnings.filter((w) => !w.resolved);
  const audioAssets = preview.assets.filter((a) => a.asset_type === 'audio');

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      <TopBar />

      <main className="max-w-7xl mx-auto px-6 py-8">
        {/* Header Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex-1 min-w-0">
              <div className="text-xs text-slate-500 tabular-nums">
                Conversion Preview · {preview.source_format.toUpperCase()} ·{' '}
                {preview.original_filename} · {totalQuestions} questions extracted
                {preview.ocr_used ? ` · OCR (${preview.ocr_status})` : ''}
              </div>
              <div className="mt-2 flex items-center gap-2 max-w-2xl">
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  aria-label="Examination title"
                  className="flex-1 px-3 py-1.5 text-xl font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
                {titleDraft.trim() !== preview.title && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveTitle}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save Title
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={handleReprocess}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reprocess
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
              <button
                type="button"
                disabled={busy || totalQuestions === 0}
                onClick={handleApprove}
                className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {preview.status === 'approved' ? 'Save & Return to Library' : 'Approve Examination'}
              </button>
            </div>
          </div>

          {/* Segmented Workspace Tabs */}
          <div className="mt-6 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'structure', label: 'Sections & Questions' },
                { id: 'answer_keys', label: `Private Answer Keys (${preview.answer_keys.length})` },
                { id: 'media', label: `Audio & Visual Assets (${preview.assets.length})` },
                { id: 'warnings', label: `Warnings (${activeWarnings.length})` },
                { id: 'settings', label: 'Exam Settings' },
              ] as Array<{ id: PreviewTab; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mt-4 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
            {error}
          </div>
        )}
        {notice && (
          <div className="mt-4 p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-800 flex items-center justify-between">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} className="underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: Structure & Questions */}
        {activeTab === 'structure' && (
          <div className="mt-6 space-y-8">
            {preview.sections.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
                No Listening or Reading sections could be recognized in this document. Try
                reprocessing or inspect the document formatting.
              </div>
            ) : (
              preview.sections.map((section) => (
                <section key={section.id} className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-slate-900">
                      {section.title} Section
                    </h2>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      {section.parts.length} parts ·{' '}
                      {section.parts.reduce((s, p) => s + p.questions.length, 0)} questions
                    </span>
                  </div>

                  {section.parts.map((part) => (
                    <div
                      key={part.id}
                      className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900">{part.title}</h3>
                          <p className="mt-1 text-sm text-slate-600">
                            {part.instructions || 'No instructions detected.'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {section.section_type === 'listening' && (
                            <label
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg ${
                                busy
                                  ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                  : 'text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer'
                              }`}
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              {audioUploadProgress !== null
                                ? `Uploading (${audioUploadProgress}%)`
                                : part.audio_asset
                                ? 'Replace Audio'
                                : 'Attach Audio'}
                              <input
                                type="file"
                                disabled={busy}
                                accept=".mp3,.wav,.ogg,.oga,.opus,.m4a,.mp4,.aac,.webm,.flac,.mpeg,.mpga,audio/*"
                                onChange={(e) => handleAudioUpload(e, part.id)}
                                className="sr-only"
                              />
                            </label>
                          )}
                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">
                            <ImageIcon className="w-3.5 h-3.5" />
                            Add Map/Image
                            <input
                              type="file"
                              accept=".png,.jpg,.jpeg,.webp,.gif,image/*"
                              onChange={(e) => handleImageUpload(e, part.id)}
                              className="sr-only"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setEditingPart(part)}
                            className="px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 rounded-lg cursor-pointer"
                          >
                            Edit Part
                          </button>
                        </div>
                      </div>

                      {part.audio_asset && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <span className="text-xs font-medium text-slate-700">
                            Audio: {part.audio_asset.original_filename}
                          </span>
                          <audio controls src={part.audio_asset.url} className="h-8 w-full sm:w-72" />
                        </div>
                      )}

                      {part.passage_content && (
                        <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg">
                          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                            Reading Passage {part.passage_title ? `— ${part.passage_title}` : ''}
                          </div>
                          <div className="mt-2 text-sm font-serif text-slate-800 whitespace-pre-line leading-relaxed max-h-60 overflow-y-auto">
                            {part.passage_content}
                          </div>
                        </div>
                      )}

                      {part.assets.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {part.assets.map((ast) => (
                            <figure
                              key={ast.id}
                              className="border border-slate-200 rounded-lg p-3 bg-slate-50"
                            >
                              <img
                                src={ast.url}
                                alt={ast.original_filename}
                                referrerPolicy="no-referrer"
                                className="max-h-56 w-auto mx-auto object-contain rounded"
                              />
                              <figcaption className="mt-2 text-xs text-slate-500 text-center">
                                {ast.original_filename}
                                {ast.page_number ? ` · Page ${ast.page_number}` : ''}
                              </figcaption>
                            </figure>
                          ))}
                        </div>
                      )}

                      <div className="divide-y divide-slate-100">
                        {part.questions.map((q) => {
                          const key = keyByQId.get(q.id);
                          return (
                            <div
                              key={q.id}
                              className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    Q{q.question_number}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{q.question_type.replace('_', ' ')}</span>
                                  {q.metadata.word_limit && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{q.metadata.word_limit}</span>
                                    </>
                                  )}
                                  {key && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        className={
                                          key.confidence === 'missing'
                                            ? 'text-amber-700 font-medium'
                                            : 'text-emerald-700 font-medium'
                                        }
                                      >
                                        {key.confidence === 'missing'
                                          ? 'No key'
                                          : 'Key extracted'}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <p className="mt-1 text-sm text-slate-900">
                                  {q.content || (
                                    <span className="italic text-amber-700">
                                      (Empty question prompt — click Edit to fill)
                                    </span>
                                  )}
                                </p>
                                {q.options.length > 0 && (
                                  <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600">
                                    {q.options.map((opt) => (
                                      <li key={opt.id}>
                                        <span className="font-semibold text-slate-800">{opt.id}.</span>{' '}
                                        {opt.text}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => setEditingQuestion({ q, key })}
                                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0 cursor-pointer"
                              >
                                Edit
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </section>
              ))
            )}
          </div>
        )}

        {/* TAB 2: Private Answer Keys */}
        {activeTab === 'answer_keys' && (
          <div className="mt-6 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-start gap-3 pb-4 border-b border-slate-200">
              <KeyRound className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Private Answer Key Inspection
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Stored separately from candidate-facing examination endpoints and never sent to
                  candidates during an examination attempt.
                </p>
              </div>
            </div>

            <AnswerKeyImportPanel
              preview={preview}
              busy={busy}
              onApplied={(updated, savedCount) => {
                setPreview(updated);
                setError(null);
                setNotice(
                  `Saved ${savedCount} recognized answer key${savedCount === 1 ? '' : 's'}.`
                );
              }}
            />

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="py-2.5 pr-4 font-medium">Section</th>
                    <th className="py-2.5 pr-4 font-medium">Q#</th>
                    <th className="py-2.5 pr-4 font-medium">Correct Answer</th>
                    <th className="py-2.5 pr-4 font-medium">Accepted Alternatives</th>
                    <th className="py-2.5 pr-4 font-medium">Confidence</th>
                    <th className="py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.answer_keys.map((key) => {
                    const q = preview.sections
                      .flatMap((s) => s.parts)
                      .flatMap((p) => p.questions)
                      .find((item) => item.id === key.question_id);

                    const formattedAns = Array.isArray(key.correct_answer)
                      ? key.correct_answer.join(', ')
                      : key.correct_answer;

                    return (
                      <tr key={key.id} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-4 capitalize text-slate-700">{key.section_type}</td>
                        <td className="py-2.5 pr-4 font-mono tabular-nums font-medium">
                          {key.question_number}
                        </td>
                        <td className="py-2.5 pr-4 font-medium text-slate-900">
                          {formattedAns || <span className="text-red-700">Missing</span>}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-slate-600">
                          {key.accepted_alternatives.join(' / ') || '—'}
                        </td>
                        <td className="py-2.5 pr-4 text-xs">
                          <span
                            className={
                              key.confidence === 'high'
                                ? 'text-emerald-700 font-medium'
                                : key.confidence === 'uncertain'
                                ? 'text-amber-700 font-medium'
                                : 'text-red-700 font-medium'
                            }
                          >
                            {key.confidence}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {q && (
                            <button
                              type="button"
                              onClick={() => setEditingQuestion({ q, key })}
                              className="text-xs font-medium text-blue-800 hover:underline cursor-pointer"
                            >
                              Edit Key
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 3: Audio & Visual Assets */}
        {activeTab === 'media' && (
          <div className="mt-6 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="text-base font-semibold text-slate-900">Listening Audio Files</h2>
              <p className="mt-1 text-xs text-slate-600">
                Upload a full Listening recording (attaches to all Listening parts and replaces
                existing full-section audio) or attach individual tracks per part inside the Sections
                tab.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <label
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white rounded-lg ${
                    busy
                      ? 'bg-slate-400 cursor-not-allowed'
                      : 'bg-blue-800 hover:bg-blue-900 cursor-pointer'
                  }`}
                >
                  <Volume2 className="w-4 h-4" />
                  {audioUploadProgress !== null
                    ? `Uploading Audio (${audioUploadProgress}%)...`
                    : 'Upload Listening Audio (MP3 / WAV / OGG / M4A / FLAC)'}
                  <input
                    type="file"
                    disabled={busy}
                    accept=".mp3,.wav,.ogg,.oga,.opus,.m4a,.mp4,.aac,.webm,.flac,.mpeg,.mpga,audio/*"
                    onChange={(e) => handleAudioUpload(e)}
                    className="sr-only"
                  />
                </label>
                {audioUploadProgress !== null && (
                  <div className="w-48 h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all duration-200"
                      style={{ width: `${audioUploadProgress}%` }}
                    />
                  </div>
                )}
              </div>
              {audioUploadError && (
                <div
                  role="alert"
                  className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800"
                >
                  {audioUploadError}
                </div>
              )}
              {audioAssets.length > 0 && (
                <div className="mt-5 divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {audioAssets.map((a) => (
                    <div key={a.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-slate-700">
                        <span className="font-medium text-slate-900">{a.original_filename}</span>
                        <span className="ml-2 text-slate-500 font-mono tabular-nums">
                          ({(a.size_bytes / (1024 * 1024)).toFixed(2)} MB)
                        </span>
                      </div>
                      <audio
                        controls
                        preload="metadata"
                        src={a.url}
                        onError={() =>
                          setAudioUploadError(
                            `Browser could not load audio asset "${a.original_filename}".`
                          )
                        }
                        className="h-8 w-full sm:w-80"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="text-base font-semibold text-slate-900">
                Extracted Maps, Diagrams & Images
              </h2>
              {preview.assets.filter((a) => a.asset_type !== 'audio').length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  No images or maps were found in the source document.
                </p>
              ) : (
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {preview.assets
                    .filter((a) => a.asset_type !== 'audio')
                    .map((a) => (
                      <figure key={a.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                        <img
                          src={a.url}
                          alt={a.original_filename}
                          referrerPolicy="no-referrer"
                          className="h-44 w-full object-contain rounded"
                        />
                        <figcaption className="mt-2 text-xs text-slate-600 text-center">
                          {a.original_filename} · {a.asset_type}
                          {a.page_number ? ` · Page ${a.page_number}` : ''}
                        </figcaption>
                      </figure>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: Conversion Warnings */}
        {activeTab === 'warnings' && (
          <div className="mt-6 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-slate-900">Conversion Diagnostics</h2>
            {activeWarnings.length === 0 ? (
              <p className="mt-3 text-sm text-emerald-700 font-medium">
                No conversion warnings remain. Ready for approval.
              </p>
            ) : (
              <ul className="mt-4 divide-y divide-slate-100">
                {activeWarnings.map((w) => (
                  <li key={w.id} className="py-3 flex items-start gap-3">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        w.severity === 'error' ? 'text-red-700' : 'text-amber-700'
                      }`}
                    />
                    <div className="text-sm text-slate-800">
                      <span className="font-mono text-xs text-slate-500 mr-2">[{w.code}]</span>
                      {w.message}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* TAB 5: Configurable Exam Settings */}
        {activeTab === 'settings' && (
          <ExamSettingsPanel
            preview={preview}
            busy={busy}
            onSave={async (settings) => {
              setBusy(true);
              try {
                const updated = await saffronApi.updateConversionMetadata(preview.id, { settings });
                setPreview(updated);
                setNotice('Examination settings saved.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Failed to save settings');
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </main>

      {/* Edit Question & Key Modal */}
      {editingQuestion && (
        <EditQuestionModal
          question={editingQuestion.q}
          answerKey={editingQuestion.key}
          onClose={() => setEditingQuestion(null)}
          onSave={async (payload) => {
            setBusy(true);
            try {
              const updated = await saffronApi.updateQuestionAndKey(
                preview.id,
                editingQuestion.q.id,
                payload
              );
              setPreview(updated);
              setEditingQuestion(null);
              setNotice(`Question ${payload.question_number ?? editingQuestion.q.question_number} updated.`);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Failed to update question');
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {/* Edit Part Modal */}
      {editingPart && (
        <EditPartModal
          part={editingPart}
          onClose={() => setEditingPart(null)}
          onSave={async (patch) => {
            setBusy(true);
            try {
              const updated = await saffronApi.updatePart(preview.id, editingPart.id, patch);
              setPreview(updated);
              setEditingPart(null);
              setNotice(`${patch.title || editingPart.title} updated.`);
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Failed to update part');
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {/* Delete Modal */}
      <Modal
        open={deleteOpen}
        title="Delete Conversion"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 cursor-pointer"
            >
              Delete Conversion
            </button>
          </>
        }
      >
        <p>Delete this conversion and all extracted files? This action cannot be undone.</p>
      </Modal>
    </div>
  );
}

function ExamSettingsPanel({
  preview,
  busy,
  onSave,
}: {
  preview: PreviewExamination;
  busy: boolean;
  onSave: (settings: PreviewExamination['settings']) => Promise<void>;
}) {
  const [listeningMins, setListeningMins] = useState(
    Math.round(preview.settings.listening_time_limit_seconds / 60)
  );
  const [readingMins, setReadingMins] = useState(
    Math.round(preview.settings.reading_time_limit_seconds / 60)
  );
  const [autoSubmit, setAutoSubmit] = useState(preview.settings.auto_submit_on_timeout);
  const [allowSeek, setAllowSeek] = useState(preview.settings.allow_audio_seek);
  const [maxPlays, setMaxPlays] = useState<string>(
    preview.settings.audio_max_plays ? String(preview.settings.audio_max_plays) : ''
  );

  return (
    <div className="mt-6 bg-white border border-slate-200 rounded-xl p-6 max-w-2xl">
      <div className="flex items-center gap-2 pb-4 border-b border-slate-200">
        <Settings2 className="w-4 h-4 text-slate-700" />
        <h2 className="text-base font-semibold text-slate-900">Examination Timing & Audio Rules</h2>
      </div>
      <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-5 text-sm">
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">
            Listening Time Limit (minutes)
          </span>
          <input
            type="number"
            min={1}
            max={180}
            value={listeningMins}
            onChange={(e) => setListeningMins(Number(e.target.value))}
            className="mt-1.5 w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">
            Reading Time Limit (minutes)
          </span>
          <input
            type="number"
            min={1}
            max={180}
            value={readingMins}
            onChange={(e) => setReadingMins(Number(e.target.value))}
            className="mt-1.5 w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">
            Max Audio Plays (blank = unlimited)
          </span>
          <input
            type="number"
            min={1}
            max={10}
            value={maxPlays}
            placeholder="Unlimited"
            onChange={(e) => setMaxPlays(e.target.value)}
            className="mt-1.5 w-full px-3 py-2 border border-slate-300 rounded-lg font-mono tabular-nums"
          />
        </label>
      </div>

      <div className="mt-5 space-y-3 text-sm">
        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={autoSubmit}
            onChange={(e) => setAutoSubmit(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300"
          />
          <span>Automatically submit examination when timer expires</span>
        </label>
        <label className="flex items-center gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={allowSeek}
            onChange={(e) => setAllowSeek(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300"
          />
          <span>Allow seeking within listening audio player</span>
        </label>
      </div>

      <div className="mt-6">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onSave({
              ...preview.settings,
              listening_time_limit_seconds: Math.max(60, listeningMins * 60),
              reading_time_limit_seconds: Math.max(60, readingMins * 60),
              auto_submit_on_timeout: autoSubmit,
              allow_audio_seek: allowSeek,
              audio_max_plays: maxPlays ? Number(maxPlays) : null,
            })
          }
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer disabled:opacity-50"
        >
          Save Settings
        </button>
      </div>
    </div>
  );
}

function EditQuestionModal({
  question,
  answerKey,
  onClose,
  onSave,
}: {
  question: CandidateQuestion;
  answerKey?: AnswerKeyEntry;
  onClose: () => void;
  onSave: (payload: {
    question_number: number;
    question_type: QuestionType;
    content: string;
    correct_answer: string | string[];
    accepted_alternatives: string[];
  }) => Promise<void>;
}) {
  const [qNum, setQNum] = useState(question.question_number);
  const [qType, setQType] = useState<QuestionType>(question.question_type);
  const [content, setContent] = useState(question.content);
  const [correctStr, setCorrectStr] = useState(
    answerKey
      ? Array.isArray(answerKey.correct_answer)
        ? answerKey.correct_answer.join(', ')
        : answerKey.correct_answer
      : ''
  );
  const [altStr, setAltStr] = useState(answerKey?.accepted_alternatives.join(' / ') || '');

  return (
    <Modal
      open={true}
      title={`Edit Question ${question.question_number}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              const correctVal =
                qType === 'multiple_choice'
                  ? correctStr
                      .split(/[,;&]+/)
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : correctStr.trim();
              const alts = altStr
                .split('/')
                .map((s) => s.trim())
                .filter(Boolean);
              void onSave({
                question_number: qNum,
                question_type: qType,
                content,
                correct_answer: correctVal,
                accepted_alternatives: alts,
              });
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer"
          >
            Save Changes
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-slate-700">Question Number</span>
            <input
              type="number"
              min={1}
              value={qNum}
              onChange={(e) => setQNum(Number(e.target.value))}
              className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-700">Question Type</span>
            <select
              value={qType}
              onChange={(e) => setQType(e.target.value as QuestionType)}
              className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              {QUESTION_TYPES.map((qt) => (
                <option key={qt.value} value={qt.value}>
                  {qt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block">
          <span className="block text-xs font-medium text-slate-700">Question Prompt</span>
          <textarea
            rows={3}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>

        <label className="block">
          <span className="block text-xs font-medium text-slate-700">
            Private Answer Key {qType === 'multiple_choice' ? '(comma-separated)' : ''}
          </span>
          <input
            type="text"
            value={correctStr}
            onChange={(e) => setCorrectStr(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>

        <label className="block">
          <span className="block text-xs font-medium text-slate-700">
            Accepted Alternatives (separated by /)
          </span>
          <input
            type="text"
            value={altStr}
            placeholder="e.g. twelve / 12"
            onChange={(e) => setAltStr(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>
      </div>
    </Modal>
  );
}

function EditPartModal({
  part,
  onClose,
  onSave,
}: {
  part: CandidatePart;
  onClose: () => void;
  onSave: (patch: {
    title: string;
    instructions: string;
    passage_title: string | null;
    passage_content: string | null;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState(part.title);
  const [instructions, setInstructions] = useState(part.instructions);
  const [passageTitle, setPassageTitle] = useState(part.passage_title || '');
  const [passageContent, setPassageContent] = useState(part.passage_content || '');

  return (
    <Modal
      open={true}
      title={`Edit ${part.title}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              void onSave({
                title,
                instructions,
                passage_title: passageTitle.trim() || null,
                passage_content: passageContent.trim() || null,
              })
            }
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer"
          >
            Save Part
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">Part Title</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">Instructions</span>
          <textarea
            rows={2}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">Passage Title (optional)</span>
          <input
            type="text"
            value={passageTitle}
            onChange={(e) => setPassageTitle(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg"
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-slate-700">Reading Passage (optional)</span>
          <textarea
            rows={6}
            value={passageContent}
            onChange={(e) => setPassageContent(e.target.value)}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-lg font-serif"
          />
        </label>
      </div>
    </Modal>
  );
}
