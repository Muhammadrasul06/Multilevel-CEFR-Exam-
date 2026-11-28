import type { ComponentType } from 'react';
import { Flag } from 'lucide-react';
import type { CandidateQuestion, QuestionType } from '../../../../shared/types.ts';

export interface QuestionRendererProps {
  question: CandidateQuestion;
  value: string | string[] | null;
  flagged: boolean;
  isCurrent: boolean;
  onChange: (val: string | string[] | null) => void;
  onToggleFlag: () => void;
  onFocusQuestion: () => void;
}

function SingleChoiceRenderer({ question, value, onChange }: QuestionRendererProps) {
  const selected = typeof value === 'string' ? value : '';
  return (
    <div className="space-y-2" role="radiogroup" aria-label={`Question ${question.question_number}`}>
      {question.options.map((opt) => {
        const checked = selected === opt.id;
        return (
          <label
            key={opt.id}
            className={`flex items-start gap-3 p-3 rounded-lg border text-sm cursor-pointer transition-colors ${
              checked
                ? 'bg-blue-50/80 border-blue-700 text-slate-900'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <input
              type="radio"
              name={`q_${question.id}`}
              value={opt.id}
              checked={checked}
              onChange={() => onChange(opt.id)}
              className="mt-0.5 w-4 h-4 text-blue-800 border-slate-300 focus:ring-blue-700"
            />
            <span>
              <span className="font-semibold text-slate-900 mr-1.5">{opt.id}.</span>
              {opt.text !== opt.id ? opt.text : ''}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function MultipleChoiceRenderer({ question, value, onChange }: QuestionRendererProps) {
  const selectedArr = Array.isArray(value) ? value : [];
  const maxSel = question.metadata.max_selections ?? null;

  function toggleOption(optId: string) {
    if (selectedArr.includes(optId)) {
      const next = selectedArr.filter((x) => x !== optId);
      onChange(next.length > 0 ? next : null);
    } else {
      if (maxSel && selectedArr.length >= maxSel) {
        // Replace earliest or prevent exceeding max
        const next = [...selectedArr.slice(1), optId];
        onChange(next);
      } else {
        onChange([...selectedArr, optId]);
      }
    }
  }

  return (
    <div className="space-y-2">
      {maxSel && (
        <p className="text-xs text-slate-500">
          Select {maxSel} options ({selectedArr.length} / {maxSel} selected)
        </p>
      )}
      {question.options.map((opt) => {
        const checked = selectedArr.includes(opt.id);
        return (
          <label
            key={opt.id}
            className={`flex items-start gap-3 p-3 rounded-lg border text-sm cursor-pointer transition-colors ${
              checked
                ? 'bg-blue-50/80 border-blue-700 text-slate-900'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={() => toggleOption(opt.id)}
              className="mt-0.5 w-4 h-4 rounded text-blue-800 border-slate-300 focus:ring-blue-700"
            />
            <span>
              <span className="font-semibold text-slate-900 mr-1.5">{opt.id}.</span>
              {opt.text}
            </span>
          </label>
        );
      })}
    </div>
  );
}

function TextInputRenderer({ question, value, onChange }: QuestionRendererProps) {
  const textVal = typeof value === 'string' ? value : '';
  return (
    <div>
      {question.metadata.word_limit && (
        <p className="mb-1.5 text-xs text-slate-500 uppercase tracking-wide">
          {question.metadata.word_limit}
        </p>
      )}
      <input
        type="text"
        value={textVal}
        onChange={(e) => onChange(e.target.value || null)}
        placeholder="Type your answer..."
        aria-label={`Answer for Question ${question.question_number}`}
        className="w-full max-w-md px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
      />
    </div>
  );
}

function MatchingRenderer({ question, value, onChange }: QuestionRendererProps) {
  const selected = typeof value === 'string' ? value : '';
  const bank = question.metadata.matching_options ?? [];

  if (bank.length > 0) {
    return (
      <select
        value={selected}
        onChange={(e) => onChange(e.target.value || null)}
        aria-label={`Select match for Question ${question.question_number}`}
        className="w-full max-w-md px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
      >
        <option value="">Select an option...</option>
        {bank.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.id}. {opt.text}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      type="text"
      value={selected}
      onChange={(e) => onChange(e.target.value.toUpperCase() || null)}
      placeholder="Enter option letter (e.g. A)"
      aria-label={`Answer for Question ${question.question_number}`}
      className="w-48 px-3.5 py-2 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
    />
  );
}

function MapLabelingRenderer({ question, value, onChange }: QuestionRendererProps) {
  const selected = typeof value === 'string' ? value : '';
  const bank = question.metadata.matching_options ?? [];

  if (bank.length > 0) {
    return (
      <select
        value={selected}
        onChange={(e) => onChange(e.target.value || null)}
        aria-label={`Map label for Question ${question.question_number}`}
        className="w-56 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
      >
        <option value="">Select label...</option>
        {bank.map((opt) => (
          <option key={opt.id} value={opt.id}>
            {opt.id} — {opt.text}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      type="text"
      value={selected}
      onChange={(e) => onChange(e.target.value || null)}
      placeholder="Enter map label (e.g. A, B, or word)"
      aria-label={`Map label for Question ${question.question_number}`}
      className="w-full max-w-xs px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
    />
  );
}

// Extensible Question-Type Registry
const QUESTION_RENDERER_REGISTRY: Record<QuestionType, ComponentType<QuestionRendererProps>> = {
  single_choice: SingleChoiceRenderer,
  multiple_choice: MultipleChoiceRenderer,
  gap_fill: TextInputRenderer,
  matching: MatchingRenderer,
  map_labeling: MapLabelingRenderer,
  short_answer: TextInputRenderer,
};

export function QuestionCard(props: QuestionRendererProps) {
  const { question, flagged, isCurrent, onToggleFlag, onFocusQuestion } = props;
  const Renderer = QUESTION_RENDERER_REGISTRY[question.question_type] ?? TextInputRenderer;

  return (
    <div
      id={`question-${question.id}`}
      onClick={onFocusQuestion}
      className={`p-5 rounded-xl border transition-colors ${
        isCurrent ? 'bg-white border-blue-700' : 'bg-white border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <span className="inline-flex items-center justify-center min-w-7 h-7 px-1.5 rounded-md bg-slate-100 text-xs font-mono font-semibold text-slate-900 tabular-nums shrink-0">
            {question.question_number}
          </span>
          <p className="text-sm font-medium text-slate-900 leading-relaxed">
            {question.content || `Question ${question.question_number}`}
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFlag();
          }}
          aria-pressed={flagged}
          title={flagged ? 'Remove review flag' : 'Flag for review'}
          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors shrink-0 cursor-pointer ${
            flagged
              ? 'bg-amber-50 border-amber-300 text-amber-800'
              : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          <span>{flagged ? 'Flagged' : 'Flag'}</span>
        </button>
      </div>

      {question.assets.length > 0 && (
        <div className="mt-3 space-y-2">
          {question.assets.map((ast) => (
            <img
              key={ast.id}
              src={ast.url}
              alt={ast.original_filename}
              referrerPolicy="no-referrer"
              className="max-h-64 rounded border border-slate-200"
            />
          ))}
        </div>
      )}

      <div className="mt-4 pl-9">
        <Renderer {...props} />
      </div>
    </div>
  );
}
