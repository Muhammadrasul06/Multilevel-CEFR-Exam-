import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2, XCircle, MinusCircle, ArrowLeft } from 'lucide-react';
import { TopBar } from '../components/TopBar.tsx';
import { saffronApi } from '../services/api.ts';
import type { ExamResult } from '../../shared/types.ts';

function formatAnswerDisplay(val: string | string[] | null): string {
  if (val === null || val === undefined) return '—';
  if (Array.isArray(val)) return val.length > 0 ? val.join(', ') : '—';
  return String(val).trim() || '—';
}

export function ResultsPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const [result, setResult] = useState<ExamResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'correct' | 'incorrect' | 'unanswered'>('all');

  useEffect(() => {
    if (!attemptId) return;
    setLoading(true);
    saffronApi
      .getResult(attemptId)
      .then((data) => setResult(data))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load result'))
      .finally(() => setLoading(false));
  }, [attemptId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50">
        <TopBar />
        <div className="max-w-6xl mx-auto px-6 py-12 text-sm text-slate-600">
          Loading examination results...
        </div>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="min-h-screen bg-slate-50">
        <TopBar />
        <div className="max-w-4xl mx-auto px-6 py-12">
          <p className="text-sm text-red-700">{error || 'Result not found.'}</p>
          <Link to="/" className="mt-4 inline-block text-sm text-blue-800 underline">
            Return to Library
          </Link>
        </div>
      </div>
    );
  }

  const filteredDetails = result.details.filter((d) =>
    filter === 'all' ? true : d.status === filter
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      <TopBar />

      <main className="max-w-6xl mx-auto px-6 py-10">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Library
        </Link>

        <div className="mt-4 pb-6 border-b border-slate-200">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            {result.examination_title}
          </h1>
          <p className="mt-1.5 text-xs text-slate-600 tabular-nums">
            Mode: {result.mode.replace('_', ' ')} · Completed{' '}
            {new Date(result.submitted_at).toLocaleString()}
          </p>
        </div>

        {/* Summary Metrics Grid */}
        <section className="mt-6 grid grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Overall Raw Score</div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {result.overall_raw_score} / {result.overall_total}
            </div>
          </div>

          {result.listening_total !== null && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Listening Score</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {result.listening_score} / {result.listening_total}
              </div>
            </div>
          )}

          {result.reading_total !== null && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="text-xs text-slate-500">Reading Score</div>
              <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {result.reading_score} / {result.reading_total}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Correct / Incorrect</div>
            <div className="mt-2 text-lg font-semibold font-mono tabular-nums">
              <span className="text-emerald-700">{result.correct_count} correct</span>
              <span className="text-slate-400 mx-1.5">·</span>
              <span className="text-red-700">{result.incorrect_count} wrong</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="text-xs text-slate-500">Unanswered</div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-700">
              {result.unanswered_count}
            </div>
          </div>
        </section>

        {/* Question-by-Question Review */}
        <section className="mt-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-slate-900">Question-by-Question Review</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: `All (${result.details.length})` },
                  { id: 'correct', label: `Correct (${result.correct_count})` },
                  { id: 'incorrect', label: `Incorrect (${result.incorrect_count})` },
                  { id: 'unanswered', label: `Unanswered (${result.unanswered_count})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    filter === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                  <th className="py-3 pl-6 pr-4 font-medium">Section & Part</th>
                  <th className="py-3 pr-4 font-medium">Q#</th>
                  <th className="py-3 pr-4 font-medium">Question</th>
                  <th className="py-3 pr-4 font-medium">Your Answer</th>
                  <th className="py-3 pr-4 font-medium">Correct Answer</th>
                  <th className="py-3 pr-6 font-medium text-right">Outcome</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredDetails.map((item) => (
                  <tr key={item.question_id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pl-6 pr-4 text-xs text-slate-600 whitespace-nowrap">
                      <span className="capitalize font-medium text-slate-800">
                        {item.section_type}
                      </span>{' '}
                      · {item.part_title}
                    </td>
                    <td className="py-3.5 pr-4 font-mono tabular-nums font-semibold text-slate-900">
                      {item.question_number}
                    </td>
                    <td className="py-3.5 pr-4 text-slate-800 max-w-md">
                      <div className="line-clamp-2">{item.prompt || '—'}</div>
                    </td>
                    <td className="py-3.5 pr-4 font-medium text-slate-900">
                      {formatAnswerDisplay(item.submitted_response)}
                    </td>
                    <td className="py-3.5 pr-4">
                      <span className="font-medium text-slate-900">
                        {formatAnswerDisplay(item.correct_answer)}
                      </span>
                      {item.accepted_alternatives.length > 0 && (
                        <div className="text-xs text-slate-500">
                          Also: {item.accepted_alternatives.join(' / ')}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 pr-6 text-right whitespace-nowrap">
                      {item.status === 'correct' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="w-4 h-4" />
                          Correct
                        </span>
                      ) : item.status === 'incorrect' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                          <XCircle className="w-4 h-4" />
                          Incorrect
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                          <MinusCircle className="w-4 h-4" />
                          Unanswered
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
