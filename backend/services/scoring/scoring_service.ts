import type {
  AnswerKeyEntry,
  CandidateQuestion,
  CandidateResponsePayload,
  CandidateSection,
  ExamMode,
  ExamResult,
  QuestionResultDetail,
  ScoringConfig,
  SectionType,
} from '../../../shared/types.ts';

function normalizeTextAnswer(val: string, config: ScoringConfig): string {
  let s = val.trim().replace(/\s+/g, ' ');
  if (!config.case_sensitive) {
    s = s.toLowerCase();
  }
  if (config.strip_punctuation !== false) {
    s = s.replace(/^[.,;:!?"'()[\]{}]+|[.,;:!?"'()[\]{}]+$/g, '').trim();
  }
  return s;
}

function toArrayResponse(val: string | string[] | null | undefined): string[] {
  if (val == null) return [];
  if (Array.isArray(val)) {
    return val.map((v) => String(v).trim()).filter(Boolean);
  }
  const s = String(val).trim();
  if (!s) return [];
  return s
    .split(/[,;&]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export function evaluateQuestionResponse(
  question: CandidateQuestion,
  key: AnswerKeyEntry | undefined,
  submitted: string | string[] | null | undefined
): {
  status: 'correct' | 'incorrect' | 'unanswered';
  pointsEarned: number;
  pointsPossible: number;
} {
  const config: ScoringConfig = key?.scoring_config ?? {
    case_sensitive: false,
    strip_punctuation: true,
    exact_set_match: true,
    points: 1,
  };
  const pointsPossible = config.points ?? 1;

  // Check unanswered
  const isUnanswered =
    submitted === null ||
    submitted === undefined ||
    (typeof submitted === 'string' && submitted.trim() === '') ||
    (Array.isArray(submitted) && submitted.length === 0);

  if (isUnanswered) {
    return { status: 'unanswered', pointsEarned: 0, pointsPossible };
  }

  if (!key || key.confidence === 'missing' || (typeof key.correct_answer === 'string' && key.correct_answer.trim() === '')) {
    return { status: 'incorrect', pointsEarned: 0, pointsPossible };
  }

  if (question.question_type === 'multiple_choice') {
    const submittedArr = toArrayResponse(submitted).map((x) =>
      normalizeTextAnswer(x, config)
    );
    const expectedArr = toArrayResponse(key.correct_answer).map((x) =>
      normalizeTextAnswer(x, config)
    );
    if (submittedArr.length === 0) {
      return { status: 'unanswered', pointsEarned: 0, pointsPossible };
    }
    const subSet = [...new Set(submittedArr)].sort();
    const expSet = [...new Set(expectedArr)].sort();
    const match =
      subSet.length === expSet.length &&
      subSet.every((val, idx) => val === expSet[idx]);

    return {
      status: match ? 'correct' : 'incorrect',
      pointsEarned: match ? pointsPossible : 0,
      pointsPossible,
    };
  }

  // Scalar comparison (single_choice, gap_fill, matching, map_labeling, short_answer)
  const submittedStr = Array.isArray(submitted)
    ? submitted.join(' ')
    : String(submitted);
  const normSub = normalizeTextAnswer(submittedStr, config);
  if (!normSub) {
    return { status: 'unanswered', pointsEarned: 0, pointsPossible };
  }

  const acceptedPool: string[] = [];
  if (Array.isArray(key.correct_answer)) {
    acceptedPool.push(...key.correct_answer);
  } else {
    acceptedPool.push(key.correct_answer);
  }
  if (Array.isArray(key.accepted_alternatives)) {
    acceptedPool.push(...key.accepted_alternatives);
  }

  const isCorrect = acceptedPool.some((candidate) => {
    const normExp = normalizeTextAnswer(String(candidate), config);
    return normExp !== '' && normSub === normExp;
  });

  return {
    status: isCorrect ? 'correct' : 'incorrect',
    pointsEarned: isCorrect ? pointsPossible : 0,
    pointsPossible,
  };
}

export function scoreExaminationAttempt(params: {
  resultId: string;
  attemptId: string;
  examinationId: string;
  examinationTitle: string;
  mode: ExamMode;
  startedAt: string;
  submittedAt: string;
  sections: CandidateSection[];
  answerKeysByQuestionId: Map<string, AnswerKeyEntry>;
  responsesByQuestionId: Map<string, CandidateResponsePayload>;
}): ExamResult {
  const details: QuestionResultDetail[] = [];

  let listeningScore = 0;
  let listeningTotal = 0;
  let hasListening = false;

  let readingScore = 0;
  let readingTotal = 0;
  let hasReading = false;

  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;

  const targetSections: SectionType[] =
    params.mode === 'full_mock' ? ['listening', 'reading'] : [params.mode];

  for (const section of params.sections) {
    if (!targetSections.includes(section.section_type)) continue;
    if (section.section_type === 'listening') hasListening = true;
    if (section.section_type === 'reading') hasReading = true;

    for (const part of section.parts) {
      for (const q of part.questions) {
        const key = params.answerKeysByQuestionId.get(q.id);
        const resp = params.responsesByQuestionId.get(q.id)?.response ?? null;
        const evalRes = evaluateQuestionResponse(q, key, resp);

        if (evalRes.status === 'correct') correctCount++;
        else if (evalRes.status === 'incorrect') incorrectCount++;
        else unansweredCount++;

        if (section.section_type === 'listening') {
          listeningScore += evalRes.pointsEarned;
          listeningTotal += evalRes.pointsPossible;
        } else {
          readingScore += evalRes.pointsEarned;
          readingTotal += evalRes.pointsPossible;
        }

        details.push({
          question_id: q.id,
          question_number: q.question_number,
          section_type: section.section_type,
          part_title: part.title,
          question_type: q.question_type,
          prompt: q.content,
          submitted_response: resp,
          correct_answer: key?.correct_answer ?? '',
          accepted_alternatives: key?.accepted_alternatives ?? [],
          status: evalRes.status,
          points_earned: evalRes.pointsEarned,
          points_possible: evalRes.pointsPossible,
        });
      }
    }
  }

  return {
    id: params.resultId,
    attempt_id: params.attemptId,
    examination_id: params.examinationId,
    examination_title: params.examinationTitle,
    mode: params.mode,
    started_at: params.startedAt,
    submitted_at: params.submittedAt,
    listening_score: hasListening ? listeningScore : null,
    listening_total: hasListening ? listeningTotal : null,
    reading_score: hasReading ? readingScore : null,
    reading_total: hasReading ? readingTotal : null,
    overall_raw_score: listeningScore + readingScore,
    overall_total: listeningTotal + readingTotal,
    correct_count: correctCount,
    incorrect_count: incorrectCount,
    unanswered_count: unansweredCount,
    details,
  };
}
