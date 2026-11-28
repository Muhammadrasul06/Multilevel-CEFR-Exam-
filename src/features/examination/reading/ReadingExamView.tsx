import type { CandidateResponsePayload, CandidateSection } from '../../../../shared/types.ts';
import { QuestionCard } from '../shared/QuestionRenderer.tsx';

interface ReadingExamViewProps {
  section: CandidateSection;
  activePartIndex: number;
  onSelectPart: (idx: number) => void;
  responses: Record<string, CandidateResponsePayload>;
  currentQuestionId: string | null;
  onSaveResponse: (questionId: string, response: string | string[] | null, flagged: boolean) => void;
  onFocusQuestion: (questionId: string) => void;
}

export function ReadingExamView({
  section,
  activePartIndex,
  onSelectPart,
  responses,
  currentQuestionId,
  onSaveResponse,
  onFocusQuestion,
}: ReadingExamViewProps) {
  const part = section.parts[activePartIndex] ?? section.parts[0];
  if (!part) {
    return (
      <div className="p-8 text-center text-sm text-slate-600">
        No parts found in Reading section.
      </div>
    );
  }

  const sharedMatchingOptions = part.questions.find(
    (q) => q.metadata.matching_options && q.metadata.matching_options.length > 0
  )?.metadata.matching_options;

  const hasLeftContent = Boolean(part.passage_content || part.assets.length > 0);

  return (
    <div className="flex flex-col h-[calc(100vh-124px)]">
      {/* Part Tabs */}
      <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center gap-2 shrink-0">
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

      {/* Split-Screen Reading Layout */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left Panel: Passage & Visual Assets */}
        <section
          aria-label="Reading Passage"
          className="h-full overflow-y-auto bg-white px-8 py-6"
        >
          <div className="max-w-[68ch] mx-auto">
            <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
              {part.title}
            </div>
            {part.passage_title && (
              <h2 className="mt-2 text-2xl font-serif font-semibold text-slate-900">
                {part.passage_title}
              </h2>
            )}

            {part.passage_content ? (
              <div className="mt-4 font-serif text-base text-slate-800 leading-[1.75] whitespace-pre-line">
                {part.passage_content}
              </div>
            ) : !hasLeftContent ? (
              <div className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-lg text-sm text-slate-600">
                {part.instructions || 'Read the prompts on the right panel to answer this part.'}
              </div>
            ) : null}

            {part.assets.length > 0 && (
              <div className="mt-6 space-y-4">
                {part.assets.map((ast) => (
                  <figure
                    key={ast.id}
                    className="border border-slate-200 rounded-lg p-3 bg-slate-50"
                  >
                    <img
                      src={ast.url}
                      alt={ast.original_filename}
                      referrerPolicy="no-referrer"
                      className="max-h-96 w-auto mx-auto object-contain rounded"
                    />
                  </figure>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Panel: Instructions & Questions */}
        <section
          aria-label="Reading Questions"
          className="h-full overflow-y-auto bg-slate-50 px-6 py-6 space-y-4"
        >
          {part.instructions && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-sm text-slate-700 leading-relaxed">
              {part.instructions}
            </div>
          )}

          {sharedMatchingOptions && sharedMatchingOptions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs font-semibold text-slate-600 uppercase tracking-wide mb-2">
                Matching Options
              </div>
              <ul className="space-y-1 text-sm text-slate-800">
                {sharedMatchingOptions.map((opt) => (
                  <li key={opt.id}>
                    <span className="font-semibold mr-1.5">{opt.id}.</span>
                    {opt.text}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-4 pb-8">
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
        </section>
      </div>
    </div>
  );
}
