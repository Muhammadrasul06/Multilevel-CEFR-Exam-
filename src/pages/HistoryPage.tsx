import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { TopBar } from '../components/TopBar.tsx';
import { saffronApi } from '../services/api.ts';
import type { AttemptHistoryItem } from '../../shared/types.ts';

export function HistoryPage() {
  const [attempts, setAttempts] = useState<AttemptHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    saffronApi
      .getAttemptHistory()
      .then(setAttempts)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load history'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar />

      <main className="max-w-6xl mx-auto px-6 py-10">
        <div className="pb-6 border-b border-slate-200">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            Examination Attempts & Results
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Review previous examination scores or resume an active in-progress session.
          </p>
        </div>

        {error && (
          <div className="mt-6 p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
            {error}
          </div>
        )}

        <section className="mt-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-sm text-slate-500">Loading history...</div>
          ) : attempts.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-600">
              No examination attempts recorded yet. Start an examination from the{' '}
              <Link to="/" className="text-blue-800 font-medium underline">
                Library
              </Link>
              .
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                    <th className="py-3 pl-6 pr-4 font-medium">Examination</th>
                    <th className="py-3 pr-4 font-medium">Mode</th>
                    <th className="py-3 pr-4 font-medium">Started</th>
                    <th className="py-3 pr-4 font-medium">Score</th>
                    <th className="py-3 pr-4 font-medium">Status</th>
                    <th className="py-3 pr-6 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {attempts.map((att) => (
                    <tr key={att.id} className="hover:bg-slate-50">
                      <td className="py-3.5 pl-6 pr-4 font-medium text-slate-900">
                        {att.examination_title}
                      </td>
                      <td className="py-3.5 pr-4 capitalize text-slate-600">
                        {att.mode.replace('_', ' ')}
                      </td>
                      <td className="py-3.5 pr-4 text-xs text-slate-500 tabular-nums">
                        {new Date(att.started_at).toLocaleString()}
                      </td>
                      <td className="py-3.5 pr-4 font-mono tabular-nums font-semibold text-slate-900">
                        {att.overall_raw_score !== null
                          ? `${att.overall_raw_score} / ${att.overall_total}`
                          : '—'}
                      </td>
                      <td className="py-3.5 pr-4 capitalize text-xs text-slate-600">
                        {att.status.replace('_', ' ')}
                      </td>
                      <td className="py-3.5 pr-6 text-right">
                        {att.status === 'in_progress' ? (
                          <Link
                            to={`/exam/${att.id}`}
                            className="text-xs font-semibold text-blue-800 hover:underline"
                          >
                            Resume
                          </Link>
                        ) : (
                          <Link
                            to={`/results/${att.id}`}
                            className="text-xs font-semibold text-blue-800 hover:underline"
                          >
                            View Results
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
