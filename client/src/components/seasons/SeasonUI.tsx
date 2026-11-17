import { useTranslation } from 'react-i18next';
import type { SeasonOverview, SeasonRank, SeasonReward, SeasonRules, SeasonStanding } from '../../shared/types/seasons';
import { seasonCosmeticId, seasonDate, seasonNumber, seasonRank, seasonText, rewardRequirementMet } from '../../lib/seasons/presentation';
import { ChevronRightIcon, SeasonIcon } from '../ui/Icons';
import { RankArtwork } from '../competition/RankArtwork';
import { PlayerPortrait } from '../social/SocialUI';
import { RewardArtwork } from '../progression/ProgressionUI';

export function SeasonRankArt({ rank }: { rank?: SeasonRank }) {
  const known = /^\/assets\/ranks\/[a-z_-]+\.(svg|webp)$/.test(rank?.asset || '') || !!seasonCosmeticId(rank?.asset ?? null);
  return <span className="season-rank-art" aria-hidden="true">{!rank ? <SeasonIcon size={40} /> : <RankArtwork tier={rank.id} asset={known ? rank.asset : undefined} />}</span>;
}
export function SeasonStandingRow({ entry, self, onOpen }: { entry: SeasonStanding; self?: boolean; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  return <button type="button" className={'season-standing' + (self ? ' is-self' : '') + (entry.championshipTier ? ' has-final-tier is-final-' + entry.championshipTier : '')} onClick={() => onOpen(entry.userId)} data-place={entry.place} data-final-tier={entry.championshipTier || undefined}>
    <span className="season-standing__place">{entry.place == null ? '—' : seasonNumber(entry.place, i18n.language)}</span>
    <PlayerPortrait name={entry.displayName} src={entry.avatarUrl} />
    <span className="season-standing__name"><bdi dir="auto">{entry.displayName}</bdi><span className="season-standing__labels">{self && <small>{t('season.you')}</small>}{entry.championshipTier && <small className="season-final-tier" title={t('championship.board.' + entry.championshipSelection, { order: entry.championshipOrder })}>{t('championship.board.' + entry.championshipTier)}</small>}</span></span>
    <span className="season-standing__rating"><strong>{seasonNumber(entry.rating, i18n.language)}</strong><small>{t('season.rating')}</small></span>
    <ChevronRightIcon className="season-standing__arrow" size={14} aria-hidden="true" />
  </button>;
}
export function SeasonRewardPreview({ reward, overview, name, avatar, compact = false, onReveal }: { onReveal?: () => void; compact?: boolean; reward: SeasonReward; overview: SeasonOverview; name: string; avatar?: string }) {
  const { t, i18n } = useTranslation();
  const rules = overview.rules!;
  const definition = reward.definition, renderer = seasonCosmeticId(definition.asset), basis = reward.rule.basis;
  const rank = seasonRank(rules, reward.rule.minimumRating);
  const requirement = basis === 'participation' ? t('season.participationRequirement', { games: reward.rule.minimumGames, opponents: reward.rule.minimumOpponents })
    : basis === 'earned_tier' ? t('season.tierRequirement', { rank: seasonText(rank?.label, i18n.language) || reward.rule.minimumRating })
      : t('season.placementRequirement', { from: 1, to: reward.rule.maximumPlace, minimum: rules.minimumPlacementField });
  const terminal = ['finalized', 'archived', 'cancelled'].includes(overview.state);
  const met = rewardRequirementMet(reward.rule, overview.ownStanding, rules) && (basis !== 'placement' || (overview.season?.qualifiedPlayers ?? 0) >= rules.minimumPlacementField);
  const state = reward.state === 'granted' ? reward.equipped ? 'equipped' : 'owned' : reward.state === 'pending' ? 'pending' : reward.state === 'review' ? 'review_required' : reward.state === 'revoked' ? 'revoked' : terminal ? 'ineligible' : met ? 'eligible' : 'preview';
  const metrics = basis === 'participation' ? [
    { label: t('season.milestoneGames'), value: overview.ownStanding?.qualifyingGames ?? 0, total: reward.rule.minimumGames ?? 0 },
    { label: t('season.milestoneOpponents'), value: overview.ownStanding?.distinctOpponents ?? 0, total: reward.rule.minimumOpponents ?? 0 },
  ] : basis === 'earned_tier' ? [
    { label: t('season.milestonePeak'), value: overview.ownStanding?.earnedPeakRating ?? 0, total: reward.rule.minimumRating ?? 0 },
  ] : [];
  const progress = metrics.length ? Math.min(100, ...metrics.map(metric => metric.value / Math.max(1, metric.total) * 100)) : 0;
  return <article data-reward-state={state} className={'season-reward season-reward--' + definition.kind + (compact ? ' is-compact' : '')} aria-label={seasonText(definition.name, i18n.language)}>
    <div className="season-reward__preview" role="img" aria-label={t('season.previewLabel', { name })}>
      <RewardArtwork reward={{ id: renderer || definition.id, kind: definition.kind }} name={name} avatar={avatar} size="browse" frameMotion={definition.kind === 'frame' ? 'ambient' : 'hover'} />
    </div>
    <div className="season-reward__copy">
      <span className="season-kicker">{t('progression.rewardKinds.' + definition.kind)}</span>
      <h3><bdi dir="auto">{seasonText(definition.name, i18n.language)}</bdi></h3>
      {!terminal && reward.state !== 'granted' && metrics.length > 0 && <div className="season-reward__progress">
        <div className="season-reward__metrics">{metrics.map(metric => <span key={metric.label}><strong>{t('season.progress', { value: seasonNumber(metric.value, i18n.language), total: seasonNumber(metric.total, i18n.language) })}</strong> {metric.label}</span>)}</div>
        <progress value={progress} max={100} aria-label={seasonText(definition.name, i18n.language)} />
      </div>}
      {!terminal && basis === 'earned_tier' && !overview.ownStanding?.qualified && (overview.ownStanding?.earnedPeakRating ?? -1) >= (reward.rule.minimumRating ?? Infinity) && <small>{t('season.tierQualificationNeeded')}</small>}
      {state !== 'preview' && <small className={'season-reward__state is-' + state}>{t('season.rewardStates.' + state)}</small>}
      {!compact && <details className="season-reward__details"><summary>{t('season.requirements')}</summary><p>{requirement}</p><p>{t('season.permanent')}</p></details>}
      {!compact && reward.state === 'granted' && onReveal && <button type="button" className="duel-text-button" onClick={onReveal}>{t('season.viewReward')}<ChevronRightIcon size={14} aria-hidden="true" /></button>}
    </div>
  </article>;
}
export function SeasonRulesContent({ rules, revision }: { rules: SeasonRules; revision: number }) {
  const { t, i18n } = useTranslation(), language = i18n.language;
  const sections = [
    ['eligibility', t('season.rule.eligibilityText')],
    ['scoring', t('season.rule.scoringText', { win: rules.scoring.magnitude, loss: rules.scoring.magnitude, draw: 0, floor: seasonNumber(rules.seed.floor, language), ceiling: seasonNumber(rules.seed.ceiling, language) })],
    ['seed', t('season.rule.' + rules.seed.mode, { base: seasonNumber(rules.seed.base, language), percent: rules.seed.carryBps / 100 })],
    ['qualification', t('season.rule.qualificationText', { games: rules.qualification.games, opponents: rules.qualification.opponents, questions: rules.qualification.minimumQuestions, percent: rules.qualification.answerCompletionBps / 100 })],
    ['repeats', t('season.rule.repeatsText', { count: rules.pairDailyCap })],
    ['forfeits', t('season.rule.forfeitsText')], ['ties', t('season.rule.tiesText')],
    ['rewards', t('season.rule.rewardsText')], ['review', t('season.rule.reviewText')],
  ];
  return <div className="season-rules"><p>{seasonText(rules.description, language)}</p><p className="season-muted">{t('season.rule.frozen', { revision })}</p>
    <section><h3>{t('season.deadline')}</h3><p>{t('season.starts', { date: seasonDate(rules.startsAtMs, language, rules.timezone) })}<br />{t('season.ends', { date: seasonDate(rules.endsAtMs, language, rules.timezone) })}</p><p>{rules.timezone} · UTC {new Date(rules.endsAtMs).toISOString()}</p><p>{t('season.rule.completionWindow', { seconds: rules.maxMatchDurationMs / 1000 })}</p></section>
    <section><h3>{t('season.rule.scope')}</h3><p>{rules.scope === 'global' ? t('season.rule.global') : seasonText(rules.topics[0]?.label, language)}</p><h4>{t('season.rule.topics')}</h4><ul>{rules.topics.map(topic => <li key={topic.id}><bdi dir="auto">{seasonText(topic.label, language)}</bdi></li>)}</ul></section>
    {sections.map(([key, text]) => <section key={key}><h3>{t('season.rule.' + key)}</h3><p>{text}</p>{key === 'qualification' && <p>{t('season.rule.lossExample')}</p>}{key === 'rewards' && <><p>{t('season.minimumField', { count: rules.minimumPlacementField })}</p><p>{t('season.rewardFamilies')}</p></>}</section>)}
  </div>;
}
