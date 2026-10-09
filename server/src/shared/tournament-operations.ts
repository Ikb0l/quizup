export type OperationsPolicy = {
  mode: 'live' | 'multi_day'; timezone: string; dayStart: string; dayEnd: string;
  roundsPerDay: number; windowMinutes: number; restMinutes: number; checkinMinutes: number;
  noShowMinutes: number; disconnectSeconds: number; appealMinutes: number;
  publication: 'automatic' | 'manual'; replayBudget: number; outageSeconds: number;
};
export function operationsPreset(mode: OperationsPolicy['mode'], timezone = 'UTC'): OperationsPolicy {
  return { mode, timezone, dayStart: '09:00', dayEnd: '21:00', roundsPerDay: mode === 'multi_day' ? 2 : 3,
    windowMinutes: mode === 'multi_day' ? 240 : 120, restMinutes: mode === 'multi_day' ? 10 : 2, checkinMinutes: mode === 'multi_day' ? 30 : 0,
    noShowMinutes: mode === 'multi_day' ? 15 : 2, disconnectSeconds: mode === 'multi_day' ? 90 : 60, appealMinutes: mode === 'multi_day' ? 15 : 0, publication: 'manual', replayBudget: 2, outageSeconds: 180 };
}
