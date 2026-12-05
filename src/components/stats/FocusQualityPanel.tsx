import { t as translate } from "../../i18n/language";
import { FOCUS_LABELS, MIN_FOCUS_SAMPLE, type FocusGroup, type FocusQuality } from '../../utils/analytics';
import { EmptyState, Foot, Section, StatTile, type StatLayout } from './StatParts';
import { boxClass } from './statLayout';

interface FocusQualityPanelProps {
  stats: FocusQuality;
  periodLabel: string;
  layout?: StatLayout;
}

const DIMENSION_TEXT = {
  time: (label: string) => translate("in the %1", label.toLowerCase()),
  weekday: (label: string) => translate("on %1", label),
  length: (label: string) => translate("in %1 sessions", label),
} as const;

function fmtAvg(avg: number | null): string {
  return avg === null ? '—' : avg.toFixed(1);
}

/** One split (time of day / weekday / length): a bar per group, height = mean rating. */
function GroupBars({
  title,
  groups,
  bestLabel,
  layout,
}: {
  title: string;
  groups: FocusGroup[];
  bestLabel?: string;
  layout: StatLayout;
}) {
  return (
    <div
      className={
        layout === 'card'
          ? 'min-w-0 pt-5 border-t border-outline-variant @min-[960px]:pt-0 @min-[960px]:border-t-0 @min-[960px]:pl-6 @min-[960px]:border-l'
          : boxClass(layout, 'min-w-0')
      }
    >
      <h3 className={`font-label-sm text-label-sm uppercase tracking-widest lg:text-caption ${layout === 'card' ? 'text-on-surface-variant mb-3' : 'text-on-surface mb-4'}`}>{title}</h3>
      <div className={`flex items-end ${layout === 'card' ? 'gap-1 h-24' : 'gap-2 h-28'}`}>
        {groups.map((g) => {
          // 1 → a third of the height, 3 → full: the floor of the scale is a
          // rated session, not zero, so an "okay" bar is not drawn as nothing.
          const h = g.average === null ? 0 : (g.average / 3) * 100;
          const isBest = g.label === bestLabel;
          return (
            <div
              key={g.label}
              className="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1"
              title={g.count > 0 ? translate("%1: %2 avg over %3 rated session%4", g.label, fmtAvg(g.average), g.count, g.count === 1 ? '' : 's') : translate("%1: no rated sessions", g.label)}
            >
              <span className="font-label-sm text-label-sm lg:text-caption text-on-surface-variant tabular-nums">{fmtAvg(g.average)}</span>
              <div className="w-full flex-1 flex items-end">
                <div
                  className={`w-full rounded-t-md origin-bottom animate-bar-grow-y ${isBest ? 'bg-primary' : g.count < MIN_FOCUS_SAMPLE ? 'bg-primary/30' : 'bg-primary/60'}`}
                  style={{ height: `${h}%` }}
                />
              </div>
              <span className={`font-label-sm text-[10px] lg:text-caption text-on-surface-variant truncate max-w-full ${layout === 'card' ? 'tracking-normal' : ''}`}>{g.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Focus quality: the 1–3 rating given after each session, split by when the
 * session started, its weekday and its length. It answers "when do I work
 * best", which hours at the desk alone cannot. Faint bars have fewer than
 * MIN_FOCUS_SAMPLE ratings and never count as the best group.
 */
export function FocusQualityPanel({ stats, periodLabel, layout = 'section' }: FocusQualityPanelProps) {
  if (stats.rated === 0) {
    return (
      <Section title={translate("Focus quality")} delay={280} layout={layout}>
        <EmptyState
          text={translate("No rated sessions in this period")}
          hint={translate("Nothing was rated between %1. Rate your focus (1–3) when you finish a session — after a few, this shows when you work best.", periodLabel)}
        />
      </Section>
    );
  }

  const best = stats.best;
  const tiles = [
    { value: fmtAvg(stats.average), label: translate("Average focus"), hint: translate("out of 3") },
    { value: `${stats.rated}`, label: translate("Rated"), hint: translate("of %1 session%2", stats.sessions, stats.sessions === 1 ? '' : 's') },
    {
      value: `${Math.round((stats.distribution[3] / stats.rated) * 100)}%`,
      label: FOCUS_LABELS[3],
      hint: translate("%1 scattered · %2 okay", stats.distribution[1], stats.distribution[2]),
    },
  ];

  const summary = best
    ? translate("You focus best %1 — %2 on average over %3 sessions.", DIMENSION_TEXT[best.dimension](best.group.label), fmtAvg(best.group.average), best.group.count)
    : translate("Rate at least %1 sessions in one time slot to see when you work best.", MIN_FOCUS_SAMPLE);
  // The card's column is narrow: short captions, as on the mock-up.
  const cardTiles = [
    { value: tiles[0].value, label: translate("Average"), hint: undefined },
    { value: tiles[1].value, label: translate("Rated"), hint: translate("of %1", stats.sessions) },
    { value: tiles[2].value, label: translate("Deep"), hint: undefined },
  ];
  const tileRow = (
    <div className={`grid grid-cols-3 ${layout === 'card' ? 'gap-4' : 'gap-6 mb-8'}`}>
      {(layout === 'card' ? cardTiles : tiles).map((t, i) => (
        <StatTile key={t.label} value={t.value} label={t.label} hint={t.hint} delay={320 + i * 60} />
      ))}
    </div>
  );
  const groupBars = (
    <>
      <GroupBars title={translate("Time of day")} groups={stats.byTimeOfDay} bestLabel={best?.dimension === 'time' ? best.group.label : undefined} layout={layout} />
      <GroupBars title={translate("Weekday")} groups={stats.byWeekday} bestLabel={best?.dimension === 'weekday' ? best.group.label : undefined} layout={layout} />
      <GroupBars title={translate("Session length")} groups={stats.byLength} bestLabel={best?.dimension === 'length' ? best.group.label : undefined} layout={layout} />
    </>
  );

  // Desktop: the summary and tiles on the left, the three splits beside them
  // divided by hairlines — one card, not three boxes inside it.
  if (layout === 'card') {
    return (
      <Section
        title={translate("Focus quality")}
        delay={280}
        layout="card"
        aside={<span className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant">{translate("1 scattered · 2 okay · 3 deep")}</span>}
      >
        {/* A half-width card stacks the splits under the summary, each at
            full width so its labels fit; a wide one sets them side by side
            between hairlines. */}
        <div className="@container">
          <div className="flex flex-col gap-6 @min-[960px]:flex-row @min-[960px]:items-start @min-[960px]:gap-8">
            <div className="@min-[960px]:w-[230px] flex-none min-w-0 flex flex-col gap-5">
              <p className="font-body-lg text-body-lg lg:text-lead text-on-surface">{summary}</p>
              {tileRow}
            </div>
            <div className="flex-1 min-w-0 grid gap-5 @min-[960px]:gap-6 @min-[960px]:grid-cols-[1.4fr_1fr_0.9fr]">
              {groupBars}
            </div>
          </div>
        </div>
        <Foot layout="card">{translate("Faint bars have fewer than")} {MIN_FOCUS_SAMPLE} {translate("ratings and never count as the best.")}</Foot>
      </Section>
    );
  }

  return (
    <Section title={translate("Focus quality")} delay={280}>
      <p className="font-body-lg text-body-lg lg:text-lead text-on-surface mb-6">{summary}</p>
      {tileRow}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">{groupBars}</div>
      <p className="font-body-sm text-body-sm lg:text-meta text-on-surface-variant mt-3">
        {translate("Mean rating per group (1 scattered · 2 okay · 3 deep). Faint bars have fewer than")} {MIN_FOCUS_SAMPLE} {translate("ratings.")}
      </p>
    </Section>
  );
}
