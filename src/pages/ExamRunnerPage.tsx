import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Clock, Send, ArrowRight, Flag, Check } from 'lucide-react';
import { saffronApi } from '../services/api.ts';
import { Modal } from '../components/Modal.tsx';
import { ListeningExamView } from '../features/examination/listening/ListeningExamView.tsx';
import { ReadingExamView } from '../features/examination/reading/ReadingExamView.tsx';
import type { AttemptState, CandidateResponsePayload, SectionType } from '../../shared/types.ts';

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isResponseAnswered(resp: CandidateResponsePayload | undefined): boolean {
  if (!resp || resp.response === null || resp.response === undefined) return false;
  if (Array.isArray(resp.response)) return resp.response.length > 0;
  return String(resp.response).trim().length > 0;
}

export function ExamRunnerPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();

  const [attempt, setAttempt] = useState<AttemptState | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [activePartIndex, setActivePartIndex] = useState<number>(0);
  const [currentQuestionId, setCurrentQuestionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [transitionModalOpen, setTransitionModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const saveTimersRef = useRef<Map<string, number>>(new Map());

  async function fetchState() {
    if (!attemptId) return;
    try {
      const state = await saffronApi.getAttemptState(attemptId);
      if (state.status !== 'in_progress') {
        navigate(`/results/${state.id}`, { replace: true });
        return;
      }
      setAttempt(state);
      setRemainingSeconds(state.remaining_seconds);
      setLoading(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load examination attempt');
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchState();
    return () => {
      for (const timer of saveTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
    };
  }, [attemptId]);

  // Reliable timer: ticks every second and re-syncs with backend every 20 seconds
  useEffect(() => {
    if (!attempt || attempt.status !== 'in_progress') return;

    const tick = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          void handleTimeoutCheck();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    const resync = window.setInterval(() => {
      if (!attemptId) return;
      void saffronApi.getAttemptState(attemptId).then((fresh) => {
        if (fresh.status !== 'in_progress') {
          navigate(`/results/${fresh.id}`, { replace: true });
        } else {
          setRemainingSeconds(fresh.remaining_seconds);
        }
      });
    }, 20000);

    return () => {
      window.clearInterval(tick);
      window.clearInterval(resync);
    };
  }, [attempt?.id, attempt?.current_section, attempt?.status]);

  async function handleTimeoutCheck() {
    if (!attemptId) return;
    try {
      const fresh = await saffronApi.getAttemptState(attemptId);
      if (fresh.status !== 'in_progress') {
        navigate(`/results/${fresh.id}`, { replace: true });
        return;
      }
      setAttempt(fresh);
      setRemainingSeconds(fresh.remaining_seconds);
      setActivePartIndex(0);
    } catch {
      // Ignore transient poll error
    }
  }

  function handleSaveResponse(
    questionId: string,
    response: string | string[] | null,
    flagged: boolean
  ) {
    if (!attempt) return;
    setCurrentQuestionId(questionId);

    // Optimistic state update
    setAttempt((prev) =>
      prev
        ? {
            ...prev,
            responses: {
              ...prev.responses,
              [questionId]: { question_id: questionId, response, flagged },
            },
          }
        : prev
    );

    const existingTimer = saveTimersRef.current.get(questionId);
    if (existingTimer) window.clearTimeout(existingTimer);

    const isText = typeof response === 'string' && response.length > 1;
    const delay = isText ? 250 : 0;

    const tid = window.setTimeout(() => {
      void saffronApi.saveResponse(attempt.id, questionId, response, flagged).catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to save response');
      });
    }, delay);
    saveTimersRef.current.set(questionId, tid);
  }

  async function handleSwitchSection(nextSec: SectionType) {
    if (!attempt) return;
    setSubmitting(true);
    try {
      const updated = await saffronApi.switchSection(attempt.id, nextSec);
      setAttempt(updated);
      setRemainingSeconds(updated.remaining_seconds);
      setActivePartIndex(0);
      setCurrentQuestionId(null);
      setTransitionModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch section');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFinalSubmit() {
    if (!attempt) return;
    setSubmitting(true);
    try {
      const result = await saffronApi.submitAttempt(attempt.id);
      navigate(`/results/${result.attempt_id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit examination');
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Preparing examination workspace...
      </div>
    );
  }

  if (!attempt) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <p className="text-sm text-red-700">{error || 'Examination attempt not found.'}</p>
        <Link to="/" className="mt-4 text-sm text-blue-800 underline">
          Return to Library
        </Link>
      </div>
    );
  }

  const activeSection =
    attempt.examination.sections.find((s) => s.section_type === attempt.current_section) ??
    attempt.examination.sections[0];

  const allQuestionsInExam = attempt.examination.sections.flatMap((s) =>
    s.parts.flatMap((p) => p.questions)
  );
  const activeSectionQuestions = activeSection
    ? activeSection.parts.flatMap((p, pIdx) =>
        p.questions.map((q) => ({ q, partIndex: pIdx }))
      )
    : [];

  const answeredCount = allQuestionsInExam.filter((q) =>
    isResponseAnswered(attempt.responses[q.id])
  ).length;
  const totalCount = allQuestionsInExam.length;

  const isFullMock = attempt.mode === 'full_mock';
  const nextSection: SectionType | null =
    isFullMock && attempt.current_section === 'listening'
      ? 'reading'
      : isFullMock && attempt.current_section === 'reading'
      ? 'listening'
      : null;

  const timerUrgent = remainingSeconds <= 300;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Shared Distraction-Free Exam Header */}
      <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
        <div className="min-w-0 flex items-center gap-4">
          <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap">
            SAFFRON
          </span>
          <span className="text-slate-300" aria-hidden="true">
            |
          </span>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-slate-900 truncate">
              {attempt.examination.title}
            </h1>
            <p className="text-xs text-slate-500 capitalize">
              {attempt.current_section} Section
              {activeSection?.parts[activePartIndex]
                ? ` · ${activeSection.parts[activePartIndex].title}`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div className="hidden sm:block text-xs text-slate-600 font-mono tabular-nums">
            {answeredCount} / {totalCount} answered
          </div>

          <div
            className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-sm font-mono font-semibold tabular-nums ${
              timerUrgent
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-slate-50 border-slate-200 text-slate-900'
            }`}
            aria-label="Remaining time"
          >
            <Clock className="w-4 h-4" />
            <span>{formatCountdown(remainingSeconds)}</span>
          </div>

          {isFullMock && nextSection === 'reading' && (
            <button
              type="button"
              onClick={() => setTransitionModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 whitespace-nowrap cursor-pointer"
            >
              Next: Reading
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubmitModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 whitespace-nowrap cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Submit Exam
          </button>
        </div>
      </header>

      {error && (
        <div className="px-6 py-2 bg-red-50 border-b border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Main Active Section Workspace */}
      <main className="flex-1 min-h-0">
        {activeSection?.section_type === 'reading' ? (
          <ReadingExamView
            section={activeSection}
            activePartIndex={activePartIndex}
            onSelectPart={setActivePartIndex}
            responses={attempt.responses}
            currentQuestionId={currentQuestionId}
            onSaveResponse={handleSaveResponse}
            onFocusQuestion={setCurrentQuestionId}
          />
        ) : activeSection ? (
          <ListeningExamView
            section={activeSection}
            activePartIndex={activePartIndex}
            onSelectPart={setActivePartIndex}
            responses={attempt.responses}
            currentQuestionId={currentQuestionId}
            settings={attempt.examination.settings}
            onSaveResponse={handleSaveResponse}
            onFocusQuestion={setCurrentQuestionId}
          />
        ) : null}
      </main>

      {/* Bottom Question Navigation Strip */}
      <footer className="sticky bottom-0 z-20 bg-white border-t border-slate-200 px-6 py-2.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {activeSectionQuestions.map(({ q, partIndex }) => {
            const resp = attempt.responses[q.id];
            const answered = isResponseAnswered(resp);
            const flagged = resp?.flagged ?? false;
            const current = currentQuestionId === q.id;

            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  setActivePartIndex(partIndex);
                  setCurrentQuestionId(q.id);
                  window.setTimeout(() => {
                    document
                      .getElementById(`question-${q.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }, 50);
                }}
                title={`Question ${q.question_number}${flagged ? ' (Flagged)' : ''}`}
                className={`relative min-w-8 h-8 px-2 rounded-md text-xs font-mono font-medium tabular-nums transition-colors cursor-pointer ${
                  current
                    ? 'bg-blue-800 text-white ring-2 ring-blue-300'
                    : answered
                    ? 'bg-slate-800 text-white'
                    : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {q.question_number}
                {flagged && (
                  <span
                    className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border border-white"
                    aria-label="Flagged"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-4 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-3.5 h-3.5 text-slate-800" />
            Answered
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Flag className="w-3.5 h-3.5 text-amber-600" />
            Flagged
          </span>
        </div>
      </footer>

      {/* Section Transition Confirmation Modal (Full Mock) */}
      <Modal
        open={transitionModalOpen}
        title="Proceed to Reading Section"
        onClose={() => setTransitionModalOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setTransitionModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              Stay on Listening
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSwitchSection('reading')}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer"
            >
              Continue to Reading
            </button>
          </>
        }
      >
        <p>
          Your Listening answers have been saved. Moving to the Reading section starts the Reading
          timer. You can still submit the complete mock examination once Reading is finished.
        </p>
      </Modal>

      {/* Final Submission Confirmation Modal */}
      <Modal
        open={submitModalOpen}
        title="Submit Examination"
        onClose={() => setSubmitModalOpen(false)}
        footer={
          <>
            <button
              type="button"
              onClick={() => setSubmitModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg cursor-pointer"
            >
              Continue Working
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleFinalSubmit}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-800 rounded-lg hover:bg-blue-900 cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Submitting...' : 'Confirm & Score'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p>
            Are you ready to submit <strong>{attempt.examination.title}</strong> for scoring?
          </p>
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 font-mono tabular-nums space-y-1">
            <div>Answered: {answeredCount} questions</div>
            <div>Unanswered: {totalCount - answeredCount} questions</div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
