import { t as translate } from "../i18n/language";
import { useCallback, useReducer } from 'react';
import { useSyncRefresh } from '../hooks/useServerSync';
import { useStatisticsPeriod } from '../hooks/useStatisticsPeriod';
import { formatDuration, formatDurationLong } from '../utils/time';
import { PeriodSelect } from '../components/stats/PeriodSelect';
import { SubjectBreakdown } from '../components/stats/SubjectBreakdown';
import { TimeHeatmap } from '../components/stats/TimeHeatmap';
import { WhenYouStudy } from '../components/stats/WhenYouStudy';
import { ConsistencyPanel } from '../components/stats/ConsistencyPanel';
import { ConsistencyCard } from '../components/stats/ConsistencyCard';
import { TaskStatsPanel } from '../components/stats/TaskStatsPanel';
import { PlanStabilityPanel } from '../components/stats/PlanStabilityPanel';
import { GoalsPanel } from '../components/stats/GoalsPanel';
import { FocusQualityPanel } from '../components/stats/FocusQualityPanel';
import { FocusTimeChart } from '../components/stats/FocusTimeChart';
import { StatTile } from '../components/stats/StatParts';
import { Statistics } from '../components/mobile/Statistics';
import { useIsMobile } from '../hooks/useIsMobile';

/**
 * One screen, one period. The header picks the range and every block below
 * recomputes from it, so subjects, rhythm, consistency, tasks and plan
 * stability always describe the same window.
 */
export function StatisticsPage() {
  const [, forceRefresh] = useReducer((x: number) => x + 1, 0);
  const refresh = useCallback(() => forceRefresh(), []);
  useSyncRefresh(refresh);

  const {
    preset,
    setPreset,
    metric,
    setMetric,
    period,
    customFrom,
    customTo,
    setCustom,
    subjectMap,
    subjectRows,
    totalMinutes,
    totalSessions,
    days,
    bucketSize,
    buckets,
    averageMinutes,
    includesToday,
    rhythm,
    consistency,
    history,
    tasks,
    stability,
    goals,
    focus,
  } = useStatisticsPeriod();
  const isMobile = useIsMobile();

  const panels = {
    subjects: (
      <SubjectBreakdown
        rows={subjectRows}
        metric={metric}
        onMetricChange={setMetric}
        totalMinutes={totalMinutes}
        totalSessions={totalSessions}
        periodLabel={period.label}
      />
    ),
    goals: <GoalsPanel goals={goals} days={period.days} />,
    rhythm: <TimeHeatmap rhythm={rhythm} periodLabel={period.label} />,
    focus: <FocusQualityPanel stats={focus} periodLabel={period.label} />,
    streak: <ConsistencyPanel stats={consistency} days={days} periodLabel={period.label} />,
    tasks: <TaskStatsPanel stats={tasks} periodLabel={period.label} />,
    plan: <PlanStabilityPanel stats={stability} subjectMap={subjectMap} periodLabel={period.label} />,
  };

  if (isMobile) {
    return (
      <Statistics
        range={period.label}
        preset={preset}
        onPreset={setPreset}
        customFrom={customFrom}
        customTo={customTo}
        onCustom={setCustom}
        tiles={[
          { label: translate("Focus"), value: formatDurationLong(totalMinutes) },
          { label: translate("Sessions"), value: totalSessions },
          {
            label: translate("Avg focus"),
            value:
              focus.average === null ? (
                '—'
              ) : (
                <>
                  {focus.average.toFixed(1)} <span className="m-sm m-mut font-normal">/ 3</span>
                </>
              ),
          },
          { label: translate("Streak"), value: translate("%1 day%2", consistency.currentStreak, consistency.currentStreak === 1 ? '' : 's') },
        ]}
        panels={{
          overview: (
            <>
              {panels.subjects}
              {panels.goals}
            </>
          ),
          focus: panels.focus,
          rhythm: (
            <>
              {panels.rhythm}
              {panels.streak}
            </>
          ),
          tasks: (
            <>
              {panels.tasks}
              {panels.plan}
            </>
          ),
        }}
      />
    );
  }

  // Desktop: header, summary tiles, then every block as a card in one grid.
  return (
    <div className="statistics-page flex flex-col w-full gap-6 pb-12">
      <header className="flex items-start justify-between gap-4 flex-wrap animate-fade-up">
        <div className="flex flex-col gap-1">
          <h1 className="text-title text-on-surface">{translate("Statistics")}</h1>
          <p className="text-lead text-on-surface-variant tabular-nums">{period.label}</p>
        </div>
        <PeriodSelect
          preset={preset}
          onChange={setPreset}
          customFrom={customFrom}
          customTo={customTo}
          onCustomChange={setCustom}
          align="end"
        />
      </header>

      <div className="statistics-summary grid gap-x-8 gap-y-5 py-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <StatTile
          value={formatDurationLong(totalMinutes)}
          label={translate("Focus")}
          hint={translate("%1 a day on average", formatDuration(Math.round(totalMinutes / period.days)))}
        />
        <StatTile
          value={totalSessions}
          label={translate("Sessions")}
          hint={totalSessions > 0 ? translate("%1 on average", formatDuration(Math.round(totalMinutes / totalSessions))) : undefined}
          delay={60}
        />
        <StatTile
          value={focus.average === null ? '—' : focus.average.toFixed(1)}
          label={translate("Avg focus")}
          hint={translate("%1 of %2 rated", focus.rated, focus.sessions)}
          delay={120}
        />
        <StatTile
          value={translate("%1 day%2", history.currentStreak, history.currentStreak === 1 ? '' : 's')}
          label={translate("Streak")}
          hint={translate("longest %1", history.longest?.length ?? 0)}
          delay={180}
        />
      </div>

      <div className="statistics-grid">
        <SubjectBreakdown
          rows={subjectRows}
          metric={metric}
          onMetricChange={setMetric}
          totalMinutes={totalMinutes}
          totalSessions={totalSessions}
          periodLabel={period.label}
          layout="card"
        />
        <GoalsPanel goals={goals} days={period.days} layout="card" />
        <FocusTimeChart
          buckets={buckets}
          size={bucketSize}
          averageMinutes={averageMinutes}
          totalMinutes={totalMinutes}
          periodLabel={period.label}
          includesToday={includesToday}
        />
        <WhenYouStudy rhythm={rhythm} periodLabel={period.label} />
        <ConsistencyCard history={history} stats={consistency} period={period} />
        <TaskStatsPanel stats={tasks} periodLabel={period.label} layout="card" />
        <FocusQualityPanel stats={focus} periodLabel={period.label} layout="card" />
        <PlanStabilityPanel stats={stability} subjectMap={subjectMap} periodLabel={period.label} layout="card" />
      </div>
    </div>
  );
}
