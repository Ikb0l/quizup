import { createDefaultChampionshipConfig } from '../../../../server/src/shared/championship';
import type { ChampionshipAdminDetail, ChampionshipCandidate, ChampionshipState } from './championshipContracts';
import { fixtureId } from './fixtures.test-support';

export function fixtureChampionship(state: ChampionshipState = 'inviting'): ChampionshipAdminDetail {
  const now = Date.now();
  const config = { ...createDefaultChampionshipConfig(now),
    title: { en: 'Autumn live final', uz: 'Kuzgi jonli final' },
    description: { en: 'A month of learning. One shared stage.', uz: 'Bir oylik bilim. Bitta umumiy sahna.' },
    venue: { en: 'Youth learning center', uz: 'Yoshlar bilim markazi' },
    address: { en: 'Tashkent, central hall', uz: 'Toshkent, markaziy zal' },
    attendanceInstructions: { en: 'Bring your student ID and arrive 30 minutes early.', uz: 'O‘quvchi guvohnomangizni olib, 30 daqiqa oldin keling.' },
    rules: { en: 'Verified qualifiers compete in supervised rounds with fresh questions.', uz: 'Tasdiqlangan ishtirokchilar yangi savollar bilan nazorat ostida bellashadi.' },
    prizes: [{ id: 'scholarship', name: { en: 'Learning scholarship', uz: 'Ta’lim stipendiyasi' }, description: { en: 'Study support for the live champion.', uz: 'Jonli chempionga ta’lim ko‘magi.' }, maximumPlace: 1 }],
  };
  return {
    schemaVersion: 1, seasonId: fixtureId, championshipId: '50000000-0000-4000-8000-000000000001',
    serverNowMs: now, available: true, state, revision: 3, config, scope: 'global', topicId: null,
    topics: [{ id: fixtureId, key: 'english', label: { en: 'English grammar', uz: 'Ingliz tili grammatikasi' }, revision: 1 }],
    cutoff: { capacity: 100, candidateCount: 105, snapshotId: 'final-snapshot', outcomeRevision: 1,
      frozenAtMs: ['draft', 'published'].includes(state) ? null : now - 86400000,
      tiePolicy: config.tiePolicy, cutoffRating: 1480, tiedAtCutoff: 3,
      selection: ['draft', 'published'].includes(state) ? 'provisional' : 'frozen', sourceChanged: false },
    own: null, capabilities: { accept: false, decline: false }, resultsPublishedAtMs: state === 'completed' ? now : null,
    counts: { pendingReview: 2, verified: 98, disqualified: 0, invited: 18, accepted: 80, waitlisted: 5, checkedIn: state === 'check_in' || state === 'completed' ? 2 : 0 },
  };
}
export function fixtureCandidate(overrides: Partial<ChampionshipCandidate> = {}): ChampionshipCandidate {
  return { userId: '50000000-0000-4000-8000-000000000011', displayName: 'Aziza Karimova', avatarUrl: '',
    qualificationOrder: 1, seasonPlace: 1, rating: 1820, qualifyingGames: 28, distinctOpponents: 12,
    ratedGames: 32, review: 'pending', reviewReason: null, invitation: 'review_pending', revision: 1,
    invitedAtMs: null, respondedAtMs: null, checkedInAtMs: null, waitlistPosition: null, honors: [], ...overrides };
}
