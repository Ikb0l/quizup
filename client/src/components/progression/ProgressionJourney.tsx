import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useProgressionStore } from '../../stores/progressionStore';
import type { ProgressionSection } from '../../shared/types/progression';
import { achievementLabel, achievementTier, localized, number } from './presentation';
import { AchievementMedal, LevelBar, RewardArtwork } from './ProgressionUI';
import { ProgressionTopics } from './ProgressionSurfaces';
import '../../styles/progression-open-layout.css';

export function Journey({ onNavigate, onOpenTopic, onPlay, onHelp, onPreferences, onExploreTopics }: {
  onNavigate: (section: ProgressionSection) => void;
  onOpenTopic: (id: string) => void;
  onPlay: () => void;
  onHelp: () => void;
  onPreferences: () => void;
  onExploreTopics?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const store = useProgressionStore();
  const snapshot = store.snapshot!, catalogue = store.catalogue!;
  const [scope, setScope] = useState<'overall' | 'topic'>('overall');
  const goals = useMemo(() => store.achievements.filter(item => !item.earned && (!['topic_breadth', 'tournament_debut', 'tournament_champion'].includes(item.family) || item.progress > 0))
    .filter((item, index, all) => all.findIndex(value => value.family === item.family) === index)
    .sort((a, b) => b.progress / b.threshold - a.progress / a.threshold).slice(0, 3), [store.achievements]);
  const milestones = catalogue.milestones.filter(item => item.scope === scope);
  const next = snapshot.nextMilestone;
  const nextRewards = catalogue.rewards.filter(item => next?.rewardIds.includes(item.id));
  const nextXp = next ? Math.max(0, (catalogue.overallThresholds[next.level - 1] || 0) - snapshot.overall.xp) : 0;
  const unlocked = catalogue.milestones.filter(item => item.scope === 'overall' && item.level <= snapshot.overall.level).length;
  return <div className="progression-journey progression-journey--open">
    <header className="progression-hero">
      <div className="progression-hero-copy">
        <h1>{t('progression.level', { level: snapshot.overall.level })}</h1>
        {!snapshot.overall.xp && <p>{t('progression.startJourneyHint')}</p>}
        <LevelBar progress={snapshot.overall} />
        <button className="duel-button progression-play" onClick={onPlay}>{t(snapshot.overall.xp ? 'progression.design.continueLearning' : 'reference.play')}</button>
      </div>
      <div className="progression-hero-art">
        <img src="/assets/progression/cover-open-library.webp" alt="" width="768" height="512" fetchPriority="high" onError={event => { event.currentTarget.hidden = true; }} />
      </div>
    </header>
    <div className="progression-daily-strip">
      <div><strong>{t('progression.design.today')}</strong><span>{t('progression.design.dailyAmount', { xp: number(snapshot.daily.earned, i18n.language), cap: number(snapshot.daily.cap, i18n.language) })}</span></div>
      <button className="duel-text-button" onClick={onHelp}>{t('progression.howXpWorks')}</button>
      <small>{t('progression.resetAt', { time: new Date(snapshot.daily.resetsAt).toLocaleString(i18n.language, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) })}</small>
    </div>
    {snapshot.unseenCount > 0 && <button className="progression-inbox-link" onClick={() => onNavigate('history')}>{t('progression.unseenRewards', { count: snapshot.unseenCount })}</button>}
    {next && <section className="progression-next-unlock">
      <div><span className="progression-next-label">{t('progression.next')}</span><h2>{nextRewards.map(reward => localized(reward.name, i18n.language)).join(' · ')}</h2><p>{t('progression.design.nextUnlockHint', { level: next.level, xp: number(nextXp, i18n.language) })}</p><button className="duel-text-button" onClick={() => onNavigate('rewards')}>{t('progression.design.exploreRewards')}</button></div>
      {nextRewards.some(reward => reward.kind !== 'title') && <div className="progression-next-art" aria-hidden="true">{nextRewards.filter(reward => reward.kind !== 'title').map(reward => <RewardArtwork key={reward.id} reward={reward} size="browse" />)}</div>}
    </section>}
    {!!goals.length && <section className="progression-goal-section"><div className="progression-section-line"><h2>{t('progression.nextGoals')}</h2><button className="duel-text-button" onClick={() => onNavigate('achievements')}>{t('progression.design.seeCollection')}</button></div><div className="progression-goals">{goals.map(goal => <button className="progression-goal" key={goal.id} onClick={() => onNavigate('achievements')}>
      <AchievementMedal family={goal.family} tier={achievementTier(goal, catalogue.achievements)} size="browse" earned={false} /><span className="progression-goal-copy"><strong>{achievementLabel(goal, i18n.language)}</strong><small>{t('progression.progressCount', { progress: number(goal.progress, i18n.language), total: number(goal.threshold, i18n.language) })}</small><span className="progression-meter" aria-hidden="true"><span style={{ width: Math.min(100, goal.progress / Math.max(1, goal.threshold) * 100) + '%' }} /></span></span>
    </button>)}</div></section>}
    <section className="progression-milestones"><div className="progression-section-line"><h2>{t('progression.milestones')}</h2><span className="progression-milestone-count">{scope === 'overall' ? t('progression.design.milestonesEarned', { count: unlocked }) : t('progression.topicLevel', { level: 50 })}</span></div>
      <div className="progression-pills" role="group" aria-label={t('progression.milestoneScope')}>{(['overall', 'topic'] as const).map(value => <button aria-pressed={scope === value} onClick={() => setScope(value)} key={value}>{t('progression.scopes.' + value)}</button>)}</div>
      {scope === 'topic' && <p className="progression-muted">{t('progression.topicMilestoneHint')}</p>}
      <ol>{milestones.map(milestone => {
        const earned = scope === 'overall' && snapshot.overall.level >= milestone.level;
        const upcoming = scope === 'overall' && next?.level === milestone.level;
        return <li className={earned ? 'is-earned' : upcoming ? 'is-next' : ''} key={milestone.level}>
          <span className="progression-milestone-number">{milestone.level}</span><div><div className="progression-milestone-heading"><strong>{t('progression.level', { level: milestone.level })}</strong><span className="progression-milestone-state">{scope === 'topic' ? t('progression.rewardKinds.title') : t(earned ? 'progression.earned' : upcoming ? 'progression.next' : 'progression.locked')}</span></div>
          <ul>{milestone.rewardIds.map(id => { const reward = catalogue.rewards.find(item => item.id === id); return reward ? <li className={'progression-milestone-reward--' + reward.kind} key={id}>{reward.kind !== 'title' && <RewardArtwork reward={reward} size="browse" />}<span>{localized(reward.name, i18n.language, t('progression.yourTopic'))}<small>{t('progression.rewardKinds.' + reward.kind)}</small></span></li> : null; })}</ul></div>
        </li>;
      })}</ol>
    </section>
    <ProgressionTopics onOpenTopic={onOpenTopic} onExploreTopics={onExploreTopics} />
    <footer className="progression-journey-settings"><button className="duel-text-button" onClick={onPreferences}>{t('progression.surface.settings')}</button></footer>
  </div>;
}
