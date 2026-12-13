import type { TFunction } from 'i18next';
export function tournamentOperationsNotice(t: TFunction, data: Record<string, unknown> | null | undefined, body: string) {
  if (data?.qualificationEvent === 'reserve_checked_in') {
    return {
      title: t('tournament2026.reserveCheckInTitle'),
      body: t('tournament2026.reserveCheckInBody', { name: data.tournamentName }),
    };
  }
  if (typeof data?.operationsKind !== 'string') return null;
  const kind = data.operationsKind;
  const key = ['pairing','window_open','checkin','replay','publication','outage','cancel'].includes(kind) ? kind : 'update';
  return { title: t('tournamentOps.notices.' + key), body: data.message || data.reason ? body : t('tournamentOps.notices.body') };
}
