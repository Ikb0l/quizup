/** Short, decoded effects. Long music is streamed separately by MusicManager. */
const cue = (file: string, group: 'ui' | 'search' | 'flow' | 'answer' | 'receipt' | 'warning' | 'result' | 'reward' | 'challenge' | 'score', gain = 1) =>
  ({ src: '/sounds/quizup/' + file + '.mp3', group, gain });

export const SOUND_CATALOGUE = {
  click: cue('click', 'ui', .4),
  navigate: cue('navigate', 'ui', .5),
  topicSelect: cue('topic-select', 'ui', .45),
  dismiss: cue('dismiss', 'ui', .4),
  searchPulse: cue('search-pulse', 'search', .3),
  matchFound: cue('match-found', 'flow', .8),
  countdown: cue('countdown', 'flow', .65),
  roundIntro: cue('round-intro', 'flow', .55),
  questionReveal: cue('question-reveal', 'flow', .6),
  answerSelect: cue('click', 'ui', .65),
  answerReceived: cue('answer-received', 'receipt', .35),
  answerCorrect: cue('answer-correct', 'answer', .85),
  answerWrong: cue('answer-wrong', 'answer', .75),
  timeout: cue('timeout', 'answer', .7),
  victory: cue('victory', 'result', .9),
  defeat: cue('defeat', 'result', .75),
  draw: cue('draw', 'result', .8),
  rankUp: cue('rank-up', 'reward', .85),
  streak: cue('streak', 'answer', .85),
  xpGain: cue('xp-gain', 'reward', .5),
  scoreDeposit: cue('xp-gain', 'score', .24),
  achievement: cue('achievement', 'reward', .7),
  timeWarning: cue('time-warning', 'warning', .45),
  error: cue('error', 'ui', .55),
  challenge: cue('challenge', 'challenge', .7),
  tournamentIntro: cue('tournament-intro', 'flow', .7),
  tournamentVictory: cue('tournament-victory', 'result', .9),
  tournamentDefeat: cue('tournament-defeat', 'result', .75),
} as const;
export type SoundEffect = keyof typeof SOUND_CATALOGUE;
export const MUSIC_SOURCES = {
  searching: '/music/quizup/searching.mp3',
  ranked: '/music/quizup/ranked.mp3',
  practice: '/music/quizup/practice.mp3',
  tournament: '/music/quizup/tournament.mp3',
} as const;
export type MusicContext = keyof typeof MUSIC_SOURCES;
export const MUSIC_GAIN: Record<MusicContext, number> = { searching: .65, ranked: 1, practice: 1, tournament: 1 };
