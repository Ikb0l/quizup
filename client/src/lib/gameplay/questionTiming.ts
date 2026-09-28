import type { QuestionData } from '../../shared/lib/nakama';

/** Duration of the non-interactive options entrance, matched by the CSS choreography. */
export const OPTIONS_ENTER_MS = 250;
/** SVG circumference used by the circular question timer (r = 29). */
export const TIMER_CIRCUMFERENCE = 182.212;

export type QuestionTiming = {
  answerStartMs: number | null;
  deadlineMs: number | null;
  readStartMs: number | null;
  remainingMs: number;
  seconds: number;
  progress: number;
  reading: boolean;
  answersReady: boolean;
  readProgress: number;
  readSeconds: number;
  optionsEntering: boolean;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Single source of truth for the answer window. `submitAnswer` and the
 * presentation clock must resolve identical boundaries from the same packet.
 */
export function resolveQuestionWindows(
  question: QuestionData | null,
  questionStartServerMs: number | null,
  timeLimitMs: number
): { answerStartMs: number | null; deadlineMs: number | null } {
  const answerStartMs = question?.answersOpenAtMs ?? questionStartServerMs ?? null;
  const deadlineMs = question?.answerDeadlineMs ?? (answerStartMs == null ? null : answerStartMs + timeLimitMs);
  return { answerStartMs, deadlineMs };
}

export function resolveQuestionTiming(
  question: QuestionData | null,
  questionStartServerMs: number | null,
  timeLimitMs: number,
  serverNowMs: number
): QuestionTiming {
  const { answerStartMs, deadlineMs } = resolveQuestionWindows(question, questionStartServerMs, timeLimitMs);
  const remainingMs = deadlineMs == null ? timeLimitMs : clamp(deadlineMs - serverNowMs, 0, timeLimitMs);
  const reading = question?.answersOpenAtMs != null && serverNowMs < question.answersOpenAtMs;
  const optionCount = question?.question.options?.length || 0;
  const answersReady = question?.answersAvailable !== false && !reading && optionCount > 0;
  const readStart = question?.questionShownAtMs;
  const readStartMs = readStart ?? null;
  const readSpan = readStart != null && answerStartMs != null ? Math.max(1, answerStartMs - readStart) : null;
  const readProgress = readSpan == null || readStart == null ? 1 : clamp((serverNowMs - readStart) / readSpan, 0, 1);
  const readSeconds = reading && answerStartMs != null ? Math.max(0, Math.ceil((answerStartMs - serverNowMs) / 1000)) : 0;
  const optionsEntering = answersReady && question?.answersOpenAtMs != null && serverNowMs - question.answersOpenAtMs < OPTIONS_ENTER_MS;

  return {
    answerStartMs,
    deadlineMs,
    readStartMs,
    remainingMs,
    seconds: Math.ceil(remainingMs / 1000),
    progress: timeLimitMs > 0 ? remainingMs / timeLimitMs : 0,
    reading,
    answersReady,
    readProgress,
    readSeconds,
    optionsEntering,
  };
}

export function questionTimingsEqual(a: QuestionTiming, b: QuestionTiming): boolean {
  return (
    a.answerStartMs === b.answerStartMs &&
    a.deadlineMs === b.deadlineMs &&
    a.readStartMs === b.readStartMs &&
    a.remainingMs === b.remainingMs &&
    a.seconds === b.seconds &&
    a.progress === b.progress &&
    a.reading === b.reading &&
    a.answersReady === b.answersReady &&
    a.readProgress === b.readProgress &&
    a.readSeconds === b.readSeconds &&
    a.optionsEntering === b.optionsEntering
  );
}

/**
 * Next instant at which the snapshot can change: the reading boundary, an
 * options-entrance end, a visible second tick or the deadline. Returning null
 * means the clock is settled until the question changes.
 */
export function nextQuestionTimingBoundaryMs(timing: QuestionTiming, serverNowMs: number): number | null {
  const candidates: number[] = [];
  const { answerStartMs, deadlineMs } = timing;

  if (answerStartMs != null) {
    if (serverNowMs < answerStartMs) {
      const nextReadSecond = answerStartMs - (Math.ceil((answerStartMs - serverNowMs) / 1000) - 1) * 1000;
      if (nextReadSecond > serverNowMs) candidates.push(nextReadSecond);
      candidates.push(answerStartMs);
    }
    const optionsClearAt = answerStartMs + OPTIONS_ENTER_MS;
    if (serverNowMs < optionsClearAt) candidates.push(optionsClearAt);
  }

  if (deadlineMs != null && serverNowMs < deadlineMs) {
    const nextAnswerSecond = deadlineMs - (Math.ceil((deadlineMs - serverNowMs) / 1000) - 1) * 1000;
    if (nextAnswerSecond > serverNowMs) candidates.push(nextAnswerSecond);
    candidates.push(deadlineMs);
  }

  return candidates.length ? Math.min(...candidates) : null;
}
