import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Headphones,
  BookOpen,
  Layers,
  Trash2,
  Download,
  Eye,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import { TopBar } from '../components/TopBar.tsx';
import { Modal } from '../components/Modal.tsx';
import { saffronApi } from '../services/api.ts';
import type { ExamLibrarySummary, ExamMode } from '../../shared/types.ts';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function LibraryPage() {
  const navigate = useNavigate();
  const [exams, setExams] = useState<ExamLibrarySummary[]>([]);
  const [pending, setPending] = useState<ExamLibrarySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ExamLibrarySummary | null>(null);
  const [detailExamId, setDetailExamId] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<Awaited<ReturnType<typeof saffronApi.getCandidateExam>> | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  async function loadData() {
    setLoading(true);
    setError(null);
    try {
      const [approvedList, pendingList] = await Promise.all([
        saffronApi.getLibrary(),
        saffronApi.getPendingConversions(),
      ]);
      setExams(approvedList);
      setPending(pendingList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load examination library');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function handleStartExam(examId: string, mode: ExamMode) {
    setStartingExamId(`${examId}:${mode}`);
    setError(null);
    try {
      const attempt = await saffronApi.startAttempt(examId, mode);
      navigate(`/exam/${attempt.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start examination');
    } finally {
      setStartingExamId(null);
    }
  }

  async function handleViewDetails(examId: string) {
    setDetailExamId(examId);
    setDetailData(null);
    try {
      const data = await saffronApi.getCandidateExam(examId);
      setDetailData(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load examination details');
      setDetailExamId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    try {
      await saffronApi.deleteExam(deleteTarget.id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete examination');
    }
  }

  const filteredExams = exams.filter((e) =>
    e.title.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
    e.original_filename.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar />

      <main className="max-w-7xl mx-auto px-6 py-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 pb-8 border-b border-slate-200">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900">
              Examination Library
            </h1>
            <p className="mt-2 text-sm text-slate-600 max-w-2xl">
              Approved CEFR mock examinations converted from your source documents. Launch an
              individual section or a timed full mock examination.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter examinations..."
              aria-label="Filter examinations"
              className="w-64 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-center justify-between"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-xs font-medium underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {pending.length > 0 && (
          <div className="mt-6 p-4 bg-amber-50 border border-amber-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  {pending.length} conversion{pending.length > 1 ? 's' : ''} awaiting review
                </p>
                <p className="text-xs text-slate-700 mt-0.5">
                  Converted documents remain in staging until you inspect warnings and approve them.
                </p>
              </div>
            </div>
            <Link
              to={`/conversions/${pending[0].id}`}
              className="px-4 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-100/60 transition-colors whitespace-nowrap shrink-0"
            >
              Review Latest ({pending[0].title})
            </Link>
          </div>
        )}

        <section className="mt-8" aria-label="Approved Examinations">
          {loading ? (
            <div className="space-y-4">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse"
                />
              ))}
            </div>
          ) : filteredExams.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl px-8 py-16 text-center">
              <div className="mx-auto w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500">
                <Upload className="w-6 h-6" />
              </div>
              <h2 className="mt-4 text-lg font-semibold text-slate-900">
                {searchQuery ? 'No matching examinations found' : 'Your examination library is empty'}
              </h2>
              <p className="mt-2 text-sm text-slate-600 max-w-md mx-auto">
                {searchQuery
                  ? 'Try clearing your search filter to see all approved examinations.'
                  : 'Upload a CEFR mock examination in PDF or DOCX format. SAFFRON extracts passages, maps, questions, and answer keys automatically.'}
              </p>
              {!searchQuery && (
                <div className="mt-6">
                  <Link
                    to="/upload"
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors"
                  >
                    Upload Mock Document
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {filteredExams.map((exam) => {
                const hasListening = exam.sections.includes('listening');
                const hasReading = exam.sections.includes('reading');
                const canFullMock = hasListening && hasReading;

                return (
                  <article
                    key={exam.id}
                    className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6 hover:bg-slate-50/60 transition-colors"
                  >
                    <div className="min-w-0">
                      <h2 className="text-lg font-semibold text-slate-900 truncate">
                        {exam.title}
                      </h2>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                        <span className="font-medium text-slate-800 uppercase">
                          {exam.source_format}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {exam.sections.length > 0
                            ? exam.sections
                                .map((s) => (s === 'listening' ? 'Listening' : 'Reading'))
                                .join(' & ')
                            : 'No sections'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{exam.total_question_count} questions</span>
                        {hasListening && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                exam.has_listening_audio ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'
                              }
                            >
                              {exam.has_listening_audio ? 'Audio ready' : 'Audio missing'}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>Approved {formatDate(exam.approved_at || exam.created_at)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      {hasListening && (
                        <button
                          type="button"
                          disabled={startingExamId !== null}
                          onClick={() => handleStartExam(exam.id, 'listening')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Headphones className="w-3.5 h-3.5 text-slate-600" />
                          Start Listening
                        </button>
                      )}
                      {hasReading && (
                        <button
                          type="button"
                          disabled={startingExamId !== null}
                          onClick={() => handleStartExam(exam.id, 'reading')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-slate-600" />
                          Start Reading
                        </button>
                      )}
                      {canFullMock && (
                        <button
                          type="button"
                          disabled={startingExamId !== null}
                          onClick={() => handleStartExam(exam.id, 'full_mock')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          Start Full Mock
                        </button>
                      )}

                      <div className="h-5 w-px bg-slate-200 mx-1 hidden sm:block" />

                      <button
                        type="button"
                        onClick={() => handleViewDetails(exam.id)}
                        title="View structure details"
                        aria-label={`View details for ${exam.title}`}
                        className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <a
                        href={`/api/exams/${encodeURIComponent(exam.id)}/export`}
                        title="Export candidate JSON"
                        aria-label={`Export JSON for ${exam.title}`}
                        className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(exam)}
                        title="Delete examination"
                        aria-label={`Delete ${exam.title}`}
                        className="p-2 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Details Modal */}
      <Modal
        open={detailExamId !== null}
        title={detailData?.title || 'Examination Details'}
        onClose={() => {
          setDetailExamId(null);
          setDetailData(null);
        }}
        footer={
          detailData && (
            <Link
              to={`/conversions/${detailData.id}`}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100"
            >
              Open in Editor
            </Link>
          )
        }
      >
        {!detailData ? (
          <p className="text-slate-500">Loading examination structure...</p>
        ) : (
          <div className="space-y-4">
            <div className="text-xs text-slate-600 tabular-nums">
              Source: {detailData.original_filename} · Schema v{detailData.schema_version}
            </div>
            {detailData.sections.map((sec) => (
              <div key={sec.id} className="border border-slate-200 rounded-lg p-3.5">
                <div className="flex items-center justify-between text-sm font-semibold text-slate-900">
                  <span>{sec.title}</span>
                  <span className="font-mono text-xs text-slate-600 tabular-nums">
                    {Math.round(sec.time_limit_seconds / 60)} min
                  </span>
                </div>
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {sec.parts.map((p) => (
                    <li key={p.id} className="flex items-center justify-between">
                      <span className="truncate pr-2">{p.title}</span>
                      <span className="font-mono tabular-nums text-slate-500 shrink-0">
                        {p.questions.length} Qs
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        open={deleteTarget !== null}
        title="Delete Examination"
        onClose={() => setDeleteTarget(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmDelete}
              className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800 cursor-pointer"
            >
              Delete Permanently
            </button>
          </>
        }
      >
        <p>
          Delete <strong>{deleteTarget?.title}</strong>? This removes the converted examination,
          extracted media assets, and any stored attempt results for this exam.
        </p>
      </Modal>
    </div>
  );
}
