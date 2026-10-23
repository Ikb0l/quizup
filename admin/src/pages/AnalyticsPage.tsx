import '../domains/operations/operations.css';
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import SavedViewsToolbar from '../components/SavedViewsToolbar';
import { Button, EmptyState, Input, PageHeader, Section, Select, Spinner } from '../components/ui';
import {
  useAnalyticsSnapshotQuery,
  useTournamentAnalyticsQuery,
} from '../domains/analytics/api';
import type {
  AnalyticsSnapshotContract,
  TournamentAnalyticsContract,
} from '../domains/analytics/contracts';
import { useCategories } from '../hooks/useCategories';

type AnalyticsTab = 'overview' | 'engagement' | 'questions' | 'tournaments' | 'retention';

const ANALYTICS_TABS: AnalyticsTab[] = [
  'overview',
  'engagement',
  'questions',
  'tournaments',
  'retention',
];

const ENGAGEMENT_WINDOWS = [14, 30, 60, 90] as const;
const QUESTION_LIMITS = [20, 50, 100] as const;
const QUESTION_SORT_OPTIONS = [
  { value: 'accuracy', label: 'Lowest Accuracy' },
  { value: 'time', label: 'Slowest Answers' },
  { value: 'shown', label: 'Most Shown' },
] as const;
const EMPTY_ENGAGEMENT: AnalyticsSnapshotContract['engagement'] = [];
const EMPTY_QUESTION_ANALYTICS: AnalyticsSnapshotContract['questionAnalytics'] = [];
const EMPTY_RETENTION_COHORTS: AnalyticsSnapshotContract['retentionCohorts'] = [];
const EMPTY_QUESTION_STATS: AnalyticsSnapshotContract['questionStats'] = {};

function parsePositiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.floor(parsed);
}

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString();
}

function round(value: number, digits = 1): string {
  return value.toFixed(digits).replace(/\.0$/, '');
}

export default function AnalyticsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { categories } = useCategories();

  const activeTab = (searchParams.get('tab') as AnalyticsTab) || 'overview';
  const engagementDays = parsePositiveInt(searchParams.get('days'), 30);
  const questionLimit = parsePositiveInt(searchParams.get('limit'), 20);
  const questionSortBy = searchParams.get('sort') || 'accuracy';
  const questionCategory = searchParams.get('category') || '';
  const questionDifficulty = searchParams.get('difficulty') || '';
  const questionSearch = searchParams.get('q') || '';

  const analyticsQuery = useAnalyticsSnapshotQuery({
    engagementDays,
    questionLimit,
    questionSortBy: questionSortBy === 'time' || questionSortBy === 'shown' ? questionSortBy : 'accuracy',
    questionCategory: questionCategory || undefined,
    questionDifficulty: questionDifficulty || undefined,
  });
  const tournamentAnalyticsQuery = useTournamentAnalyticsQuery();

  const partialError = analyticsQuery.data?.warnings?.length
    ? `Analytics notice: ${analyticsQuery.data.warnings.join(', ')}`
    : null;

  const stats = analyticsQuery.data?.stats || null;
  const engagement = analyticsQuery.data?.engagement || EMPTY_ENGAGEMENT;
  const questionAnalytics = analyticsQuery.data?.questionAnalytics || EMPTY_QUESTION_ANALYTICS;
  const questionStats = analyticsQuery.data?.questionStats || EMPTY_QUESTION_STATS;
  const retentionCohorts = analyticsQuery.data?.retentionCohorts || EMPTY_RETENTION_COHORTS;

  const filteredQuestionAnalytics = useMemo(() => {
    const needle = questionSearch.trim().toLowerCase();
    return questionAnalytics.filter((item) => {
      if (!needle) return true;
      return (
        item.questionText.toLowerCase().includes(needle) ||
        item.category.toLowerCase().includes(needle) ||
        item.difficulty.toLowerCase().includes(needle)
      );
    });
  }, [questionAnalytics, questionSearch]);

  const questionStatsRows = useMemo(() => {
    const rows = Object.entries(questionStats).map(([category, statsForCategory]) => ({
      category,
      ...statsForCategory,
    }));
    const needle = questionSearch.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (questionCategory && row.category !== questionCategory) return false;
        if (!needle) return true;
        return row.category.toLowerCase().includes(needle);
      })
      .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  }, [questionCategory, questionSearch, questionStats]);

  const overviewInsights = useMemo(() => {
    const peakDay = engagement.reduce<(typeof engagement)[number] | null>(
      (best, row) => (!best || row.activeUsers > best.activeUsers ? row : best),
      null,
    );
    const totalMatches = engagement.reduce((sum, row) => sum + row.totalMatches, 0);
    const totalSessions = engagement.reduce((sum, row) => sum + row.totalSessions, 0);
    const totalSessionSeconds = engagement.reduce((sum, row) => sum + row.totalSessionSeconds, 0);
    const avgSessionSeconds = totalSessions > 0 ? totalSessionSeconds / totalSessions : null;
    const weakestQuestion = filteredQuestionAnalytics.reduce<(typeof filteredQuestionAnalytics)[number] | null>(
      (best, row) => (row.accuracyPct === null ? best : !best || best.accuracyPct === null || row.accuracyPct < best.accuracyPct ? row : best),
      null,
    );
    const strongestRetention = retentionCohorts.reduce<(typeof retentionCohorts)[number] | null>(
      (best, row) => (row.day7Pct == null ? best : !best || best.day7Pct == null || row.day7Pct > best.day7Pct ? row : best),
      null,
    );

    return {
      peakDay,
      avgMatchesPerDay: engagement.length ? totalMatches / engagement.length : 0,
      avgSessionsPerDay: engagement.length ? totalSessions / engagement.length : 0,
      avgSessionSeconds,
      weakestQuestion,
      strongestRetention,
    };
  }, [engagement, filteredQuestionAnalytics, retentionCohorts]);

  function updateSearchParams(updates: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  }

  if (analyticsQuery.isLoading && !analyticsQuery.data) {
    return (
      <div className="page-shell operations-page">
        <div className="flex items-center justify-center py-16">
          <Spinner />
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell operations-page space-y-6">
      <PageHeader
        title="Analytics"
        subtitle="Understand player activity, content quality, and retention."
        actions={(
          <Button
            variant="secondary"
            loading={analyticsQuery.isFetching || tournamentAnalyticsQuery.isFetching}
            onClick={() => void Promise.all([analyticsQuery.refetch(), tournamentAnalyticsQuery.refetch()])}
          >
            Refresh
          </Button>
        )}
      />

      <SavedViewsToolbar
        storageKey="analytics-page"
        searchParams={searchParams}
        onApply={(next) => setSearchParams(next)}
      />

      {partialError && (
        <div className="rounded-2xl border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800">
          {partialError}
        </div>
      )}
      {stats?.activityPipeline && (
        <details className="operations-disclosure text-sm text-slate-700">
          <summary>Data coverage and refresh status</summary>
          Activity coverage starts {stats.activityPipeline.coverageStartAt} UTC.
          {' '}Last ping: {stats.activityPipeline.lastActivityAt || 'none'}.
          {' '}Retention refresh: {stats.activityPipeline.lastRetentionAt || 'none'}.
          {(stats.wau == null || stats.mau == null) && ' Incomplete windows are shown as unavailable.'}
        </details>
      )}

      <div className="admin-tabs">
        {ANALYTICS_TABS.map((tab) => (
          <button
            key={tab}
            aria-current={activeTab === tab ? 'page' : undefined}
            type="button"
            onClick={() => updateSearchParams({ tab })}
            className={`rounded-t-xl px-4 py-3 text-sm font-medium capitalize transition ${
              activeTab === tab
                ? 'border-b-2 border-primary-600 text-primary-700'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <OverviewTab
          stats={stats}
          insights={overviewInsights}
          retentionCohorts={retentionCohorts}
          tournamentAnalytics={tournamentAnalyticsQuery.data || null}
          engagement={engagement}
        />
      )}

      {activeTab === 'engagement' && (
        <EngagementTab
          engagement={engagement}
          days={engagementDays}
          onDaysChange={(value) => updateSearchParams({ days: String(value) })}
        />
      )}

      {activeTab === 'questions' && (
        <QuestionsTab
          categories={categories.map((item) => ({ key: item.categoryKey, name: item.name }))}
          questionAnalytics={filteredQuestionAnalytics}
          questionStatsRows={questionStatsRows}
          questionLimit={questionLimit}
          questionSortBy={questionSortBy}
          questionCategory={questionCategory}
          questionDifficulty={questionDifficulty}
          questionSearch={questionSearch}
          onFilterChange={(updates) => updateSearchParams(updates)}
        />
      )}

      {activeTab === 'tournaments' && (
        <TournamentAnalyticsSection
          isLoading={tournamentAnalyticsQuery.isLoading && !tournamentAnalyticsQuery.data}
          data={tournamentAnalyticsQuery.data || null}
        />
      )}

      {activeTab === 'retention' && (
        <RetentionTab retentionCohorts={retentionCohorts} />
      )}
    </div>
  );
}

function OverviewTab({
  stats,
  insights,
  retentionCohorts,
  tournamentAnalytics,
  engagement,
}: {
  stats: AnalyticsSnapshotContract['stats'];
  insights: {
    peakDay: AnalyticsSnapshotContract['engagement'][number] | null;
    avgMatchesPerDay: number;
    avgSessionsPerDay: number;
    avgSessionSeconds: number | null;
    weakestQuestion: AnalyticsSnapshotContract['questionAnalytics'][number] | null;
    strongestRetention: AnalyticsSnapshotContract['retentionCohorts'][number] | null;
  };
  retentionCohorts: AnalyticsSnapshotContract['retentionCohorts'];
  tournamentAnalytics: TournamentAnalyticsContract | null;
  engagement: AnalyticsSnapshotContract['engagement'];
}) {
  if (!stats) {
    return <EmptyState title="No analytics data" subtitle="Dashboard stats are not available yet." />;
  }

  return (
    <div className="space-y-6">
      <div className="operations-metrics">
        <MetricCard title="Daily Active Users" value={stats.dau?.toLocaleString() ?? 'Unavailable'} subtitle="Today" color="blue" />
        <MetricCard title="Weekly Active Users" value={stats.wau?.toLocaleString() ?? 'Unavailable'} subtitle="Last 7 days" color="green" />
        <MetricCard title="Monthly Active Users" value={stats.mau?.toLocaleString() ?? 'Unavailable'} subtitle="Last 30 days" color="purple" />
        <MetricCard title="Total Users" value={stats.totalUsers.toLocaleString()} subtitle="All time" color="slate" />
        <MetricCard title="Matches Today" value={stats.matchesToday.toLocaleString()} color="yellow" />
        <MetricCard title="Active Tournaments" value={stats.activeTournaments.toString()} color="pink" />
        <MetricCard title="Total Donations" value={`$${(stats.totalDonationsCents / 100).toFixed(2)}`} color="green" />
        <MetricCard
          title="Tournament Completion"
          value={`${tournamentAnalytics?.completionRate || 0}%`}
          subtitle="Completed vs cancelled"
          color="blue"
        />
      </div>

      <Section title="Players and matches" subtitle="Daily activity across the selected reporting window.">
        <EngagementChart engagement={engagement} />
      </Section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Engagement Signals" subtitle="Quick operating readout from recent activity.">
          <InsightRow
            label="Peak active day"
            value={
              insights.peakDay
                ? `${insights.peakDay.activeUsers.toLocaleString()} on ${formatDate(insights.peakDay.date)}`
                : 'No data'
            }
          />
          <InsightRow label="Average matches / day" value={round(insights.avgMatchesPerDay)} />
          <InsightRow label="Average sessions / day" value={round(insights.avgSessionsPerDay)} />
          <InsightRow label="Average session length" value={insights.avgSessionSeconds == null ? 'Unavailable' : `${round(insights.avgSessionSeconds / 60)} min`} />
        </Section>

        <Section title="Content Health" subtitle="Spot difficult or brittle content without changing tabs.">
          <InsightRow
            label="Weakest question"
            value={
              insights.weakestQuestion
                ? `${insights.weakestQuestion.accuracyPct}% in ${insights.weakestQuestion.category}`
                : 'No data'
            }
          />
          <InsightRow
            label="Retention leader"
            value={
              insights.strongestRetention
                ? `${insights.strongestRetention.day7Pct}% day 7 for ${insights.strongestRetention.cohortDate}`
                : 'No data'
            }
          />
          <InsightRow
            label="Tracked cohorts"
            value={retentionCohorts.length > 0 ? retentionCohorts.length.toString() : '0'}
          />
        </Section>

        <Section title="Tournament Health" subtitle="High-level participation and lifecycle shape.">
          <InsightRow label="Unique participants" value={(tournamentAnalytics?.uniqueParticipants || 0).toLocaleString()} />
          <InsightRow label="Total participations" value={(tournamentAnalytics?.totalParticipations || 0).toLocaleString()} />
          <InsightRow label="Avg participants / tournament" value={(tournamentAnalytics?.avgParticipantsPerTournament || 0).toString()} />
          <InsightRow label="Active tournaments" value={stats.activeTournaments.toString()} />
        </Section>
      </div>
    </div>
  );
}

function EngagementTab({
  engagement,
  days,
  onDaysChange,
}: {
  engagement: AnalyticsSnapshotContract['engagement'];
  days: number;
  onDaysChange: (days: number) => void;
}) {
  const tableRows = engagement.slice(-Math.min(14, engagement.length)).reverse();

  return (
    <div className="space-y-6">
      <Section
        title="User Engagement"
        subtitle="Compare activity, match volume, and session depth over time."
        actions={(
          <div className="flex flex-wrap gap-2">
            {ENGAGEMENT_WINDOWS.map((windowSize) => (
              <Button
                key={windowSize}
                size="sm"
                variant={windowSize === days ? 'primary' : 'secondary'}
                onClick={() => onDaysChange(windowSize)}
              >
                {windowSize}d
              </Button>
            ))}
          </div>
        )}
      >
        {engagement.length === 0 ? (
          <EmptyState title="No engagement data" subtitle="The selected window has no daily activity rows." />
        ) : (
          <>
            <EngagementChart engagement={engagement} />

            <div className="operations-table admin-table-scroll">
              <table className="min-w-full divide-y divide-slate-200">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Date</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Active Users</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Matches</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Sessions</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Avg Session</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {tableRows.map((day) => (
                    <tr key={day.date}>
                      <td className="px-4 py-3 text-sm text-slate-700">{formatDate(day.date)}</td>
                      <td className="px-4 py-3 text-sm font-medium text-slate-900">{day.activeUsers.toLocaleString()}</td>
                      <td className="px-4 py-3 text-sm text-slate-700">{day.totalMatches.toLocaleString()}</td>
                      <td className="px-4 py-3 text-sm text-slate-700">{day.totalSessions.toLocaleString()}</td>
                      <td className="px-4 py-3 text-sm text-slate-700">{day.avgSessionSeconds == null ? 'Unavailable' : `${round(day.avgSessionSeconds / 60)} min`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

function QuestionsTab({
  categories,
  questionAnalytics,
  questionStatsRows,
  questionLimit,
  questionSortBy,
  questionCategory,
  questionDifficulty,
  questionSearch,
  onFilterChange,
}: {
  categories: Array<{ key: string; name: string }>;
  questionAnalytics: AnalyticsSnapshotContract['questionAnalytics'];
  questionStatsRows: Array<{
    category: string;
    total: number;
    easy: number;
    medium: number;
    hard: number;
  }>;
  questionLimit: number;
  questionSortBy: string;
  questionCategory: string;
  questionDifficulty: string;
  questionSearch: string;
  onFilterChange: (updates: Record<string, string | null>) => void;
}) {
  return (
    <div className="space-y-6">
      <Section title="Question Health" subtitle="Filter coverage and performance issues by category, difficulty, and investigation lens.">
        <div className="grid gap-3 md:grid-cols-5">
          <Input
            placeholder="Search question or category"
            value={questionSearch}
            onChange={(event) => onFilterChange({ q: event.target.value || null })}
          />
          <Select
            value={questionCategory}
            onChange={(event) => onFilterChange({ category: event.target.value || null })}
          >
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category.key} value={category.key}>
                {category.name}
              </option>
            ))}
          </Select>
          <Select
            value={questionDifficulty}
            onChange={(event) => onFilterChange({ difficulty: event.target.value || null })}
          >
            <option value="">All difficulties</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </Select>
          <Select
            value={questionSortBy}
            onChange={(event) => onFilterChange({ sort: event.target.value || null })}
          >
            {QUESTION_SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <Select
            value={String(questionLimit)}
            onChange={(event) => onFilterChange({ limit: event.target.value || null })}
          >
            {QUESTION_LIMITS.map((limit) => (
              <option key={limit} value={limit}>
                Top {limit}
              </option>
            ))}
          </Select>
        </div>
      </Section>

      <Section title="Coverage by Category" subtitle="Question counts by difficulty so you can spot thin categories.">
        {questionStatsRows.length === 0 ? (
          <EmptyState title="No category coverage" subtitle="No question coverage rows match the current filters." />
        ) : (
          <div className="operations-table admin-table-scroll">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Category</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Total</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Easy</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Medium</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Hard</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {questionStatsRows.map((row) => (
                  <tr key={row.category}>
                    <td className="px-4 py-3 text-sm font-medium capitalize text-slate-900">{row.category.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{row.total}</td>
                    <td className="px-4 py-3 text-sm text-green-700">{row.easy}</td>
                    <td className="px-4 py-3 text-sm text-yellow-700">{row.medium}</td>
                    <td className="px-4 py-3 text-sm text-rose-700">{row.hard}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Question Performance" subtitle="Drill into the selected slice of weakest or hottest questions.">
        {questionAnalytics.length === 0 ? (
          <EmptyState title="No question analytics" subtitle="No questions matched the current query." />
        ) : (
          <div className="operations-table admin-table-scroll">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Question</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Category</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Difficulty</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Accuracy</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Times Shown</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Avg Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {questionAnalytics.map((question) => (
                  <tr key={question.id}>
                    <td className="max-w-md px-4 py-3 text-sm text-slate-900">{question.questionText}</td>
                    <td className="px-4 py-3 text-sm capitalize text-slate-700">{question.category}</td>
                    <td className="px-4 py-3 text-sm capitalize text-slate-700">{question.difficulty}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-200">
                          <div
                            className={`h-full rounded-full ${
                              (question.accuracyPct ?? 0) < 30
                                ? 'bg-rose-500'
                                : (question.accuracyPct ?? 0) < 60
                                  ? 'bg-yellow-500'
                                  : 'bg-green-500'
                            }`}
                            style={{ width: `${question.accuracyPct === null ? 0 : Math.max(2, question.accuracyPct)}%` }}
                          />
                        </div>
                        <span>{question.accuracyPct === null ? 'Insufficient data (20 views needed)' : `${question.accuracyPct}%`}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-slate-700">{question.timesShown}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{round(question.avgAnswerTimeMs / 1000)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function TournamentAnalyticsSection({
  isLoading,
  data,
}: {
  isLoading: boolean;
  data: TournamentAnalyticsContract | null;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Spinner />
      </div>
    );
  }

  if (!data) {
    return <EmptyState title="No tournament analytics" subtitle="Tournament reporting is not available right now." />;
  }

  return (
    <div className="space-y-6">
      <div className="operations-metrics">
        <MetricCard title="Unique Participants" value={data.uniqueParticipants.toString()} color="blue" />
        <MetricCard title="Total Participations" value={data.totalParticipations.toString()} color="green" />
        <MetricCard title="Avg Participants" value={data.avgParticipantsPerTournament.toString()} subtitle="Per tournament" color="purple" />
        <MetricCard title="Completion Rate" value={`${data.completionRate}%`} color="yellow" />
      </div>

      <Section title="Tournaments by Status" subtitle="Lifecycle mix across the tournament catalog.">
        <div className="operations-metrics">
          {Object.entries(data.byStatus || {}).map(([status, count]) => (
            <div key={status} className="operations-metric text-center">
              <p className="text-sm capitalize text-slate-500">{status.replace(/_/g, ' ')}</p>
              <p className="mt-1 text-2xl font-bold text-slate-900">{count}</p>
            </div>
          ))}
        </div>
      </Section>
    </div>
  );
}

function RetentionTab({
  retentionCohorts,
}: {
  retentionCohorts: AnalyticsSnapshotContract['retentionCohorts'];
}) {
  const average = (key: 'day1Pct' | 'day7Pct' | 'day30Pct') => {
    const mature = retentionCohorts.map((row) => row[key]).filter((value): value is number => value != null);
    return mature.length ? `${round(mature.reduce((sum, value) => sum + value, 0) / mature.length)}%` : 'Unavailable';
  };

  return (
    <div className="space-y-6">
      <div className="operations-metrics">
        <MetricCard title="Average Day 1" value={average('day1Pct')} color="blue" />
        <MetricCard title="Average Day 7" value={average('day7Pct')} color="green" />
        <MetricCard title="Average Day 30" value={average('day30Pct')} color="purple" />
      </div>

      <Section title="Retention Cohorts" subtitle="Recent cohort performance across key checkpoints.">
        {retentionCohorts.length === 0 ? (
          <EmptyState title="No retention data" subtitle="Retention cohorts have not been populated yet." />
        ) : (
          <div className="operations-table admin-table-scroll">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Cohort</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Size</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Day 1</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Day 7</th>
                  <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">Day 30</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {retentionCohorts.map((cohort) => (
                  <tr key={cohort.cohortDate}>
                    <td className="px-4 py-3 text-sm text-slate-700">{cohort.cohortDate}</td>
                    <td className="px-4 py-3 text-sm font-medium text-slate-900">{cohort.cohortSize}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{cohort.day1Pct == null ? 'Pending' : `${cohort.day1Pct}%`}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{cohort.day7Pct == null ? 'Pending' : `${cohort.day7Pct}%`}</td>
                    <td className="px-4 py-3 text-sm text-slate-700">{cohort.day30Pct == null ? 'Pending' : `${cohort.day30Pct}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function MetricCard({
  title,
  value,
  subtitle,
  color,
}: {
  title: string;
  value: string;
  subtitle?: string;
  color: 'blue' | 'green' | 'purple' | 'slate' | 'yellow' | 'pink';
}) {
  return (
    <div className="operations-metric" data-tone={color === 'yellow' ? 'warning' : undefined}>
      <p className="text-sm text-slate-600">{title}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
    </div>
  );
}

function EngagementChart({ engagement }: { engagement: AnalyticsSnapshotContract['engagement'] }) {
  if (!engagement.length) return <EmptyState title="No engagement data" subtitle="The selected window has no daily activity rows." />;
  return <div className="operations-chart" role="img" aria-label="Daily active players and matches. Detailed values are available in the Engagement table.">
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={engagement} margin={{ top: 12, right: 16, bottom: 8, left: 0 }} accessibilityLayer>
        <CartesianGrid vertical={false} stroke="#e1e8e1" strokeDasharray="3 5" />
        <XAxis dataKey="date" tickFormatter={value => new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} tick={{ fill: '#62766b', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={40} />
        <YAxis allowDecimals={false} tick={{ fill: '#62766b', fontSize: 11 }} tickLine={false} axisLine={false} width={44} />
        <Tooltip labelFormatter={value => formatDate(String(value))} contentStyle={{ borderRadius: 8, borderColor: '#e1e8e1', fontSize: 12 }} />
        <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, paddingTop: 16 }} />
        <Line name="Players" dataKey="activeUsers" type="monotone" stroke="#246b50" strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
        <Line name="Matches" dataKey="totalMatches" type="monotone" stroke="#9a7c42" strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  </div>;
}

function InsightRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 py-2 last:border-b-0 last:pb-0">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-right text-sm font-medium text-slate-900">{value}</span>
    </div>
  );
}
