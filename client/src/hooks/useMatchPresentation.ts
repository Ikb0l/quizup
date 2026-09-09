import { useEffect, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useCategoryStore } from '../stores/categoryStore';
import { useGameStore } from '../stores/gameStore';

export function useMatchIdentity() {
  const user = useAuthStore(state => state.user);
  const { players, isSpectator, matchCategory, queueParentCategory, queueSubcategories, matchMode, queueMode } = useGameStore();
  const categories = useCategoryStore(state => state.categories);
  const left = (isSpectator ? players[0] : players.find(player => player.userId === user?.userId)) || players[0];
  const right = players.find(player => player.userId !== left?.userId);
  const topic = categories.find(category => category.id === (matchCategory || queueSubcategories[0] || queueParentCategory));
  return { user, left, right, topic, isSpectator, practice: (matchMode || queueMode) === 'practice' };
}


export function useQuestionClock() {
  const { questionStartServerMs, serverTimeOffsetMs, timeLimitMs } = useGameStore();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 100); return () => clearInterval(timer); }, []);
  const remaining = questionStartServerMs == null ? timeLimitMs : Math.max(0, Math.min(timeLimitMs, questionStartServerMs + timeLimitMs - (now - (serverTimeOffsetMs || 0))));
  return { seconds: Math.ceil(remaining / 1000), progress: timeLimitMs > 0 ? remaining / timeLimitMs : 0 };
}
