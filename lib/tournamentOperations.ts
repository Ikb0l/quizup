import type { OperationsPolicy } from '../server/src/shared/tournament-operations';
export type { OperationsPolicy } from '../server/src/shared/tournament-operations';
export { operationsPreset } from '../server/src/shared/tournament-operations';
export type OperationsWindow = {
  id: string; bracketType: string; roundNumber: number; finalNumber: number; wave: number;
  opensAt: string; closesAt: string; checkinAt: string; heldReason: string | null; revision: number; personal?: boolean;
};
export type MatchAdmission = {
  state: string; opensAt?: string; closesAt?: string; checkinAt?: string; restUntil?: string;
  timezone?: string; reason?: string | null; revision?: number;
};
export type OperationsMatch = {
  id: string; bracketType: string; roundNumber: number; matchNumber: number; status: string;
  revision: number; hold: string | null; generation: number; player1Id: string | null; player2Id: string | null;
  player1ParticipantId?: string | null; player2ParticipantId?: string | null;
  player1Name: string | null; player2Name: string | null; admission: MatchAdmission; appealUntil: string | null;
  bestOf: number; wins1: number; wins2: number;
};
export type OperationsCase = {
  id: string; matchId: string; openedBy: string; kind: string; status: string; description: string;
  evidence: string[]; assignedAdminId: string | null; resolution: string | null; createdAt: string; revision: number;
  notes: Array<{ authorId: string; body: string; evidence: string[]; createdAt: string }>;
};
export type OperationsDetail = {
  tournamentId: string; enabled: boolean; revision: number; policy: OperationsPolicy | null;
  heldReason: string | null; outageAt: string | null; publicationState: string | null;
  publicationDueAt: string | null; publicationVersion: number; archivedAt: string | null; serverNow: string;
  windows: OperationsWindow[]; matches: OperationsMatch[]; checkins: string[];
  availability: Array<{ startsAt: string; endsAt: string }>; cases: OperationsCase[];
  publications: Array<{ version: number; reason: string; created_at: string; standings: Array<Record<string, unknown>> }>;
};
export type OperationsAdminDetail = OperationsDetail & {
  worker?: { state: 'healthy' | 'starting' | 'delayed' | 'failed'; lastSuccessAt: string | null;
    lastErrorAt: string | null; lastError: string | null; pendingProgression: boolean;
    pendingSince: string | null; progressionError: string | null; attempts: number };
  roles: string[]; staff: Array<{ adminId: string; name: string; role: string; active: boolean }>;
  availableStaff: Array<{ id: string; name: string; level: string }>;
  timeline: Array<{ operation_id: string; actor_id: string; action: string; reason: string; created_at: string }>;
  delivery: { pending: number; delivered: number; failed: number; telegram?: Record<string, number>; realtime?: Record<string, number> };
  rewardAdjustments: Array<{ id: string; user_id: string; publication_version: number; previous_reward: Record<string, unknown>; corrected_reward: Record<string, unknown>; status: string; resolution: string | null }>;
  templates: Array<{ id: string; name: string; policy: OperationsPolicy; eventSettings: Record<string, unknown> }>;
  availabilityResponses: Array<{ userId: string; name: string; windows: Array<{ startsAt: string; endsAt: string }>; updatedAt: string }>;
  waitlist: Array<{ userId: string; position: number; status: string; name: string }>;
  contentBudget: { availableQuestions: number; recommendedQuestions: number; maximumGamesPerPlayer: number; sufficientForWorstCase: boolean; message: string };
};
export type CalendarPreview = { policy: OperationsPolicy; windows: OperationsWindow[]; minimumWindowMinutes: number; waves: number };
export type RecoveryPreview = { revision: number; asOf: string; extendMinutes: number; policy: OperationsPolicy; windows: OperationsWindow[]; impactHash: string };
export type ReplayPreview = {
  revision: number; allowed: boolean; issue: string | null; publicationVersion: number; impactHash: string;
  matches: Array<{ id: string; roundNumber: number; bracketType: string; matchNumber: number; status: string; ordinal: number }>;
  content?: { frozen: boolean; freshQuestions: number | null; requiredQuestions: number };
  replayReserve?: { reserved: number; used: number; requested: number; exceeded: boolean };
  schedule?: { windows: OperationsWindow[]; matches: Array<{ id: string; opensAt?: string; closesAt?: string; afterPreviousMatch?: boolean }> };
  attempts: Array<{ id: string; matchId: string; ordinal: number }>; rewardClaims: unknown[];
};
export function roundLabel(w: Pick<OperationsWindow, 'bracketType' | 'roundNumber'> & { finalNumber?: number; matchNumber?: number }): string {
  return w.bracketType === 'grand_final' ? ((w.finalNumber ?? w.matchNumber) === 2 ? 'Grand final reset' : 'Grand final') : `${w.bracketType === 'losers' ? 'Losers' : 'Winners'} · round ${w.roundNumber}`;
}
/** Use assigned match times in the player's calendar, including rescheduled days. */
export function personalCalendarWindows(windows: OperationsWindow[], matches: OperationsMatch[], checkinMinutes: number): OperationsWindow[] {
  return windows.map(window => {
    const match = matches.find(m => m.bracketType === window.bracketType && m.roundNumber === window.roundNumber &&
      (window.finalNumber === 0 || window.finalNumber === m.matchNumber) && m.admission.opensAt && m.admission.closesAt);
    if (!match) return window;
    const opensAt = match.admission.opensAt!, closesAt = match.admission.closesAt!;
    return { ...window, opensAt, closesAt, personal: true,
      checkinAt: match.admission.checkinAt || new Date(Date.parse(opensAt) - checkinMinutes * 60000).toISOString(),
      heldReason: match.hold || window.heldReason, revision: window.revision + match.revision };
  });
}
// Attendance is keyed by the event-local opening day, even when the
// check-in window starts the previous evening or a match was rescheduled.
export function dayCheckin(data: OperationsDetail, allowed: boolean) {
  const minutes = data.policy?.checkinMinutes || 0;
  if (!allowed || minutes <= 0) return { pendingCheckin: undefined, checkedIn: false };
  const now = Date.parse(data.serverNow);
  const formatter = new Intl.DateTimeFormat('en', {
    timeZone: data.policy?.timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const days = new Set<string>();
  function add(open: string, close: string, start: number) {
    if (!(start <= now && now < Date.parse(close))) return;
    const parts = formatter.formatToParts(new Date(open));
    days.add(['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-'));
  }
  for (const match of data.matches) {
    const { opensAt, closesAt } = match.admission;
    if (opensAt && closesAt && !['completed', 'forfeit', 'bye'].includes(match.status))
      add(opensAt, closesAt, Date.parse(opensAt) - minutes * 60000);
  }
  for (const window of data.windows) add(window.opensAt, window.closesAt, Date.parse(window.checkinAt));
  const pendingCheckin = Array.from(days).find(day => !data.checkins.includes(day));
  return { pendingCheckin, checkedIn: days.size > 0 && !pendingCheckin };
}

export function csvText(rows: unknown[][]): string {
  return '\uFEFF' + rows.map(row => row.map(value => {
    let s = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n');
}
export function calendarText(eventId: string, name: string, windows: OperationsWindow[], now = new Date()): string {
  const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
  const utc = (value: string | Date) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Beneficial Knowledge//Tournaments//EN', 'CALSCALE:GREGORIAN', ...windows.flatMap(w => [
    'BEGIN:VEVENT', `UID:${eventId}-${w.id || `${w.bracketType}-${w.roundNumber}-${w.finalNumber}`}@beneficial-knowledge`,
    `DTSTAMP:${utc(now)}`, `DTSTART:${utc(w.opensAt)}`, `DTEND:${utc(w.closesAt)}`,
    `SUMMARY:${escape(`${name} · ${roundLabel(w)}`)}`, `DESCRIPTION:${escape(w.heldReason || 'Tournament playing window')}`, `SEQUENCE:${w.revision || 0}`, 'END:VEVENT',
  ]), 'END:VCALENDAR'];
  // RFC 5545 folding counts UTF-8 octets, never splits a Unicode character.
  return lines.map(line => {
    let folded = '', width = 0;
    for (const char of line) {
      const bytes = new TextEncoder().encode(char).length;
      if (width + bytes > 75) { folded += '\r\n '; width = 1; }
      folded += char; width += bytes;
    }
    return folded;
  }).join('\r\n') + '\r\n';
}
export function downloadText(name: string, body: string, type: string): void {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = name;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
