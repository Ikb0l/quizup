import { useCallback, useEffect } from 'react';
import { useSettingsStore } from '../../stores/settingsStore';
import { triggerHaptic, type HapticPattern } from '../haptics';
import { soundManager, type SoundEffect } from './SoundManager';
import { isAudioPageActive } from './audioLifecycle';

// Hook for playing sounds in components
export function useSoundEffects() {
  const enabled = useSettingsStore(state => state.settings.soundEffectsEnabled);
  // Initialize sound manager on mount
  useEffect(() => {
    if (enabled) void soundManager.initInterface(true).catch(() => {});
  }, [enabled]);
  useEffect(() => {
    const unlock = () => soundManager.unlock();
    document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    document.addEventListener('keydown', unlock, true);
    document.addEventListener('click', unlock, true);
    return () => {
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
      document.removeEventListener('click', unlock, true);
    };
  }, []);

  const play = useCallback((effect: SoundEffect) => {
    soundManager.play(effect);
  }, []);

  const stop = useCallback((effect: SoundEffect) => {
    soundManager.stop(effect);
  }, []);

  const stopAll = useCallback(() => {
    soundManager.stopAll();
  }, []);

  return { play, stop, stopAll };
}

// Pre-defined sound trigger functions for common game events
const triggerHapticIfEnabled = (pattern: HapticPattern = 'selection') => {
  const { settings } = useSettingsStore.getState();
  if (!settings.hapticsEnabled || !isAudioPageActive()) return;
  triggerHaptic(pattern);
};

type GlobalMatchFoundState = typeof globalThis & {
  __quizMatchFoundState?: {
    lastMatchFoundAt: number;
  };
};

const MATCH_FOUND_DEBOUNCE_MS = 1000;

const getMatchFoundState = () => {
  const globalScope = globalThis as GlobalMatchFoundState;
  if (!globalScope.__quizMatchFoundState) {
    globalScope.__quizMatchFoundState = { lastMatchFoundAt: 0 };
  }
  return globalScope.__quizMatchFoundState;
};

export const gameSounds = {
  prepareMatch: () => { void soundManager.init(true).catch(() => {}); },
  onMatchFound: () => {
    // Debounce to avoid double-trigger on fast duplicate events/HMR reloads.
    const state = getMatchFoundState();
    const now = Date.now();
    if (now - state.lastMatchFoundAt < MATCH_FOUND_DEBOUNCE_MS) {
      return;
    }
    state.lastMatchFoundAt = now;
    soundManager.stopGroup('search');
    soundManager.stop('matchFound');
    soundManager.play('matchFound');
    triggerHapticIfEnabled('notification');
  },
  onCountdown: (tournament = false) => {
    soundManager.stopAll();
    soundManager.play(tournament ? 'tournamentIntro' : 'countdown');
  },
  onRoundIntro: (key: string) => { soundManager.stopRound(); soundManager.playOnce('roundIntro', key); },
  onDecisiveRound: (key: string, overtime: boolean) => {
    soundManager.stopRound();
    // Existing, already-budgeted cues; no extra download, loop or vibration.
    soundManager.playOnce(overtime ? 'tournamentIntro' : 'matchFound', key);
  },
  onQuestionReveal: () => { soundManager.stopRound(); soundManager.play('questionReveal'); },
  onAnswerSelect: () => {
    soundManager.stopGroup('flow');
    soundManager.stopGroup('warning');
    soundManager.play('answerSelect');
    triggerHapticIfEnabled('selection');
  },
  onAnswerCorrect: (gain = 100) => {
    soundManager.stopRound();
    if (gain > 0) soundManager.playWithVolume('answerCorrect', gain);
    triggerHapticIfEnabled('success');
  },
  onAnswerWrong: (gain = 100) => {
    soundManager.stopRound();
    if (gain > 0) soundManager.playWithVolume('answerWrong', gain);
    triggerHapticIfEnabled('error');
  },
  onAnswerReceived: () => soundManager.play('answerReceived'),
  onTimeout: (gain = 100) => { soundManager.stopRound(); if (gain > 0) soundManager.playWithVolume('timeout', gain); },
  onVictory: (tournament = false) => {
    soundManager.stopRound();
    soundManager.play(tournament ? 'tournamentVictory' : 'victory');
    triggerHapticIfEnabled('success');
  },
  onDefeat: (tournament = false) => {
    soundManager.stopRound();
    soundManager.play(tournament ? 'tournamentDefeat' : 'defeat');
    triggerHapticIfEnabled('error');
  },
  onRankUp: () => soundManager.play('rankUp'),
  onDraw: () => { soundManager.stopRound(); soundManager.play('draw'); },
  onChallenge: (id: string) => soundManager.playOnce('challenge', 'challenge:' + id),
  onError: () => soundManager.play('error'),
  onStreak: (tier = 1, gain = 100) => {
    soundManager.stopRound();
    if (gain > 0) soundManager.playWithVolume('streak', gain, 1 + .06 * (Math.max(1, Math.min(5, tier)) - 1));
    triggerHapticIfEnabled('success');
  },
  onScoreDeposit: (packet = 0, gain = 100) => {
    if (gain > 0) soundManager.playWithVolume('scoreDeposit', gain, 1 + Math.min(2, Math.max(0, packet)) * .12);
  },
  stopScoreDeposits: () => soundManager.stop('scoreDeposit'),
  onTimeWarning: () => soundManager.play('timeWarning'),
  onClick: () => {
    soundManager.play('click');
    triggerHapticIfEnabled('selection');
  },
};

export default useSoundEffects;
