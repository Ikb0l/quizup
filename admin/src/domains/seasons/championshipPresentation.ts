import { createDefaultChampionshipConfig, createDefaultOnlineChampionshipSettings, onlineChampionshipIssues } from '../../../../server/src/shared/championship';
import type { ChampionshipConfig, ChampionshipOperation, ChampionshipState } from './championshipContracts';
import type { SeasonAdminDetail } from './contracts';

export const championshipStateLabels: Record<ChampionshipState, string> = {
  draft: 'Event draft', published: 'Qualification open', inviting: 'Invitations open',
  check_in: 'Event check-in', completed: 'Results published', cancelled: 'Cancelled',
};
export const championshipOperationLabels: Record<ChampionshipOperation, string> = {
  publish: 'Publish event details', qualify: 'Freeze qualification list',
  open_check_in: 'Open check-in', expire_invitations: 'Close unanswered invitations',
  sync_online_results: 'Publish recorded tournament results', publish_results: 'Publish final results', cancel: 'Cancel championship',
};
export const championshipOperationDescriptions: Record<ChampionshipOperation, string> = {
  publish: 'Publish the capacity, event details, prizes and cutoff rules to students. These settings become fixed for this championship.',
  qualify: 'Take a permanent snapshot of the finalized season standings. The first eligible candidates reserve the available places; invitations follow identity review.',
  open_check_in: 'Close all unanswered invitations, pending reservations and waitlist places. Then record attendance for verified students who accepted their invitations.',
  expire_invitations: 'Close reservations that were not accepted before the RSVP deadline. Confirmed attendees keep their places.',
  sync_online_results: 'Import the completed tournament’s recorded finish places, award medals and create prize records. Finish places cannot be entered manually.',
  publish_results: 'Publish the reviewed live-event finish places, award achievement medals and create physical prize records. Published results cannot be edited.',
  cancel: 'Cancel the live championship and close its invitations. The online season and its rating results remain recorded.',
};
export const CHAMPIONSHIP_TIE_COPY = 'Season rating, then qualifying games, distinct opponents, rated games, and finally account ID. This orders tournament places; shared positions on the season leaderboard stay the same.';
export function defaultEventConfig(season: SeasonAdminDetail): ChampionshipConfig {
  const base = createDefaultChampionshipConfig(season.serverNowMs);
  const eventStart = Math.max(season.rules.endsAtMs + 7 * 86400000, season.serverNowMs + 7 * 86400000);
  return { ...base, delivery: 'online', capacity: 128, online: createDefaultOnlineChampionshipSettings(128, season.rules.timezone), title: { en: `${season.season.name.en} finals`.slice(0, 100), uz: `${season.season.name.uz} finali`.slice(0, 100) },
    description: { en: 'The highest-ranked eligible students compete in an online championship.', uz: 'Talablarni bajargan eng yuqori reytingli ishtirokchilar onlayn finalda bellashadi.' },
    eventStartsAtMs: eventStart, eventEndsAtMs: null, timezone: season.rules.timezone,
    rsvpDeadlineMs: eventStart - 3 * 86400000,
    attendanceInstructions: { en: 'Accept your invitation and open the tournament before its scheduled start. Stay connected between rounds.', uz: 'Taklifni qabul qiling va belgilangan vaqtdan oldin turnirni oching. Raundlar orasida aloqada qoling.' },
    rules: { en: 'Qualification uses the finalized season standings. Accept your invitation before the deadline. The online bracket determines the champion; empty places receive byes. Games do not change season rating.', uz: 'Yo‘llanmalar mavsumning yakuniy reyting jadvali asosida beriladi. Taklifni muddatidan oldin qabul qiling. G‘olib onlayn turnirda aniqlanadi. Bo‘sh o‘rinlar avtomatik o‘tish beradi. O‘yinlar mavsum reytingini o‘zgartirmaydi.' },
  };
}
export function eventConfigIssues(config: ChampionshipConfig, season: Pick<SeasonAdminDetail, 'rules'>, requireComplete = true): string[] {
  const issues: string[] = onlineChampionshipIssues(config);
  if (requireComplete && config.delivery === 'online' && !config.online?.topicKey) issues.push('Choose a tournament-only question topic.');
  if (!Number.isSafeInteger(config.capacity) || config.capacity < 1 || config.capacity > 1000) issues.push('Choose a capacity between 1 and 1,000.');
  for (const key of ['title', 'description', 'venue', 'address', 'attendanceInstructions', 'rules'] as const) {
    if (config.delivery === 'online' && (key === 'venue' || key === 'address')) continue;
    if (requireComplete && (!config[key].en.trim() || !config[key].uz.trim())) issues.push(`Complete ${key === 'attendanceInstructions' ? 'attendance instructions' : key} in English and Uzbek.`);
  }
  if (!Number.isSafeInteger(config.eventStartsAtMs) || config.eventStartsAtMs <= season.rules.endsAtMs) issues.push('Schedule the final after the season ends.');
  if (config.eventEndsAtMs !== null && (!Number.isSafeInteger(config.eventEndsAtMs) || config.eventEndsAtMs <= config.eventStartsAtMs)) issues.push('The event end must be after its start.');
  if (!Number.isSafeInteger(config.rsvpDeadlineMs) || config.rsvpDeadlineMs <= season.rules.endsAtMs || config.rsvpDeadlineMs >= config.eventStartsAtMs) issues.push('Set the RSVP deadline after the season closes and before the event starts.');
  if (config.delivery === 'online') {
    const earliestReply = season.rules.endsAtMs + season.rules.maxMatchDurationMs + 3600000;
    if (config.rsvpDeadlineMs < earliestReply) issues.push('Allow the maximum match duration plus one hour after the season ends before the RSVP deadline.');
    if (config.eventStartsAtMs < config.rsvpDeadlineMs + 60000) issues.push('Allow at least one minute between the RSVP deadline and tournament start.');
  }
  try { new Intl.DateTimeFormat('en', { timeZone: config.timezone }).format(); } catch { issues.push('Choose a valid display timezone.'); }
  const ids = new Set<string>();
  for (const prize of config.prizes) {
    if (!/^[a-z0-9_-]{1,64}$/.test(prize.id) || ids.has(prize.id)) issues.push('Give every prize a unique ID using letters, numbers, hyphens or underscores.');
    ids.add(prize.id);
    if (requireComplete && (!prize.name.en.trim() || !prize.name.uz.trim() || !prize.description.en.trim() || !prize.description.uz.trim())) issues.push('Complete each prize name and description in both languages.');
    if (!Number.isSafeInteger(prize.maximumPlace) || prize.maximumPlace < 1 || prize.maximumPlace > config.capacity) issues.push('Each prize cutoff must be within the event capacity.');
  }
  return [...new Set(issues)];
}
