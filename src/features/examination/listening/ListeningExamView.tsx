import type { CandidateResponsePayload, CandidateSection, ExamSettings } from '../../../../shared/types.ts';
import { AudioPlayer } from './AudioPlayer.tsx';
import { QuestionCard } from '../shared/QuestionRenderer.tsx';

interface ListeningExamViewProps {
  section: CandidateSection;
  activePartIndex: number;
  onSelectPart: (idx: number) => void;
  responses: Record<string, CandidateResponsePayload>;
  currentQuestionId: string | null;
  settings: ExamSettings;
  onSaveResponse: (questionId: string, response: string | string[] | null, flagged: boolean) => void;
  onFocusQuestion: (questionId: string) => void;
}

export function ListeningExamView({
  section,
  activePartIndex,
  onSelectPart,
  responses,
  currentQuestionId,
  settings,
  onSaveResponse,
  onFocusQuestion,
}: ListeningExamViewProps) {
  const part = section.parts[activePartIndex] ?? section.parts[0];
  if (!part) {
    return (
      <div className="p-8 text-center text-sm text-slate-600">
        No parts found in Listening section.
      </div>
    );
  }

  // Gather shared matching options if part uses matching/map_labeling
  const sharedMatchingOptions = part.questions.find(
    (q) => q.metadata.matching_options && q.metadata.matching_options.length > 0
  )?.metadata.matching_options;

  return (
    <div className="max-w-5xl mx-auto px-6 py-6 space-y-6">
      {/* Part Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {section.parts.map((p, idx) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onSelectPart(idx)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              idx === activePartIndex
                ? 'bg-blue-800 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {p.title}
          </button>
        ))}
      </div>

      {/* Audio Player */}
      <AudioPlayer
        asset={part.audio_asset}
        partTitle={part.title}
        maxPlays={settings.audio_max_plays}
        allowSeek={settings.allow_audio_seek}
      />

      {/* Part Instructions */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-base font-semibold text-slate-900">{part.title}</h2>
        {part.instructions && (
          <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">{part.instructions}</p>
        )}

        {part.assets.length > 0 && (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            {part.assets.map((ast) => (
              <figure key={ast.id} className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <img
                  src={ast.url}
                  alt={ast.original_filename}
                  referrerPolicy="no-referrer"
                  className="max-h-72 w-auto mx-auto object-contain rounded"
                />
              </figure>
            ))}
          </div>
        )}

        {sharedMatchingOptions && sharedMatchingOptions.length > 0 && (
          <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-lg">
            <div className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2">
              Options
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-sm text-slate-800">
              {sharedMatchingOptions.map((opt) => (
                <li key={opt.id}>
                  <span className="font-semibold mr-1.5">{opt.id}.</span>
                  {opt.text}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Questions */}
      <div className="space-y-4">
        {part.questions.map((q) => {
          const resp = responses[q.id];
          return (
            <QuestionCard
              key={q.id}
              question={q}
              value={resp?.response ?? null}
              flagged={resp?.flagged ?? false}
              isCurrent={currentQuestionId === q.id}
              onChange={(val) => onSaveResponse(q.id, val, resp?.flagged ?? false)}
              onToggleFlag={() =>
                onSaveResponse(q.id, resp?.response ?? null, !(resp?.flagged ?? false))
              }
              onFocusQuestion={() => onFocusQuestion(q.id)}
            />
          );
        })}
      </div>
    </div>
  );
}
