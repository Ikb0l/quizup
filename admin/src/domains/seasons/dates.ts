export function toDateInput(ms: number) { return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString().slice(0, 16) : ''; }
export function fromDateInput(value: string) { return new Date(`${value}Z`).getTime(); }

export function toZonedDateInput(ms: number, timezone: string): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms);
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value;
    return `${value('year')}-${value('month')}-${value('day')}T${value('hour')}:${value('minute')}`;
  } catch { return ''; }
}

/** Reject nonexistent wall times; choose the later occurrence on a repeated hour. */
export function fromZonedDateInput(value: string, timezone: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const wall = Date.parse(`${value}Z`);
  if (!Number.isFinite(wall) || new Date(wall).toISOString().slice(0,16) !== value) return NaN;
  const matches = new Set<number>();
  for (const hours of [-48,-24,0,24,48]) {
    const sample = wall + hours * 3600000;
    const local = toZonedDateInput(sample,timezone);
    if (!local) return NaN;
    const offset = Date.parse(`${local}Z`) - sample;
    const candidate = wall - offset;
    if (toZonedDateInput(candidate,timezone) === value) matches.add(candidate);
  }
  return matches.size ? Math.max(...matches) : NaN;
}

/** Calculate from the original anchor every time, so Jan 31 → Feb 28 → Mar 31. */
export function monthlySeasonDates(anchorMs: number, timezone: string, index = 0) {
  const anchor = toZonedDateInput(anchorMs,timezone);
  if (!anchor || !Number.isInteger(index) || index < 0) return { startsAtMs: NaN, endsAtMs: NaN };
  function shifted(months: number, subtractDay = false) {
    const d = new Date(`${anchor}Z`), day = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth()+months);
    const last = new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();
    d.setUTCDate(Math.min(day,last) - (subtractDay ? 1 : 0));
    return fromZonedDateInput(d.toISOString().slice(0,16),timezone);
  }
  return { startsAtMs: shifted(index), endsAtMs: shifted(index+1,true) };
}

export function seasonDateLabel(ms: number, timezone: string) {
  if (!Number.isFinite(ms)) return 'Choose a date';
  try { return new Intl.DateTimeFormat('en', {timeZone:timezone,dateStyle:'medium',timeStyle:'short'}).format(ms); }
  catch { return 'Choose a timezone'; }
}
