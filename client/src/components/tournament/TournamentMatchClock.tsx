import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MatchAdmission } from '../../../../lib/tournamentOperations';

/** Display time only. Match admission always comes from the server. */
export function TournamentMatchClock({ admission, serverNow, active }: { admission: MatchAdmission; serverNow: string; active: boolean }) {
  const { t, i18n } = useTranslation();
  const [elapsed, setElapsed] = useState(0);
  type Schedule = { opens?: string; closes?: string; previous?: [string, string] };
  const [schedule, setSchedule] = useState<Schedule>({ opens: admission.opensAt, closes: admission.closesAt });
  if (schedule.opens !== admission.opensAt || schedule.closes !== admission.closesAt) {
    setSchedule({
      opens: admission.opensAt, closes: admission.closesAt,
      previous: active && schedule.opens && schedule.closes ? [schedule.opens, schedule.closes] : undefined,
    });
  }
  const ticking = active && ['scheduled', 'checkin_required', 'rest'].includes(admission.state);
  useEffect(() => {
    if (!ticking) return;
    const started = performance.now();
    const update = () => setElapsed(performance.now() - started);
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [serverNow, ticking]);
  const now = Date.parse(serverNow) + elapsed;
  const target = admission.state === 'rest' ? admission.restUntil
    : ['scheduled', 'checkin_required'].includes(admission.state) ? admission.opensAt : null;
  const seconds = target ? Math.max(0, Math.ceil((Date.parse(target) - now) / 1000)) : 0;
  const counting = ticking && seconds > 0;
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  const time = (value: string) => new Date(value).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const date = (value: string) => new Date(value).toLocaleDateString(i18n.language, { month: i18n.language.startsWith('uz') ? '2-digit' : 'short', day: 'numeric' });
  if (!admission.opensAt || !admission.closesAt) return null;
  const sameDay = new Date(admission.opensAt).toDateString() === new Date(admission.closesAt).toDateString();
  return <div className="t-ops-clock">
    {active && schedule.previous && <span className="t-ops-clock__change" role="status">
      {t('tournamentOps.scheduleChanged')}{' '}
      <s>{schedule.previous.map(value => date(value) + ' · ' + time(value)).join(' – ')}</s>
      {' → '}{date(admission.opensAt)} · {time(admission.opensAt)} – {sameDay ? '' : date(admission.closesAt) + ' · '}{time(admission.closesAt)}
      {' ('}{Intl.DateTimeFormat().resolvedOptions().timeZone}{')'}
    </span>}
    <span className="t-ops-clock__label">{t(counting ? admission.state === 'rest' ? 'tournamentOps.restEndsIn' : 'tournamentOps.startsIn' : 'tournamentOps.playingWindow')}</span>
    <strong className="t-ops-clock__value" role={counting ? 'timer' : undefined} aria-live="off">
      {counting ? clock : `${time(admission.opensAt)} – ${time(admission.closesAt)}`}
    </strong>
    <span className="t-ops-clock__date">
      {date(admission.opensAt)}{counting ? ` · ${time(admission.opensAt)} – ${sameDay ? '' : date(admission.closesAt) + ' · '}${time(admission.closesAt)}` : sameDay ? '' : ` – ${date(admission.closesAt)}`}
    </span>
  </div>;
}
