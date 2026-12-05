import { t as translate } from "../../i18n/language";
import type { CalendarEvent, Subject } from '../../types';
import { timeFromDate } from '../../utils/time';
import { eventFillColor, isDarkTheme } from '../../utils/color';
import { canResizeEvent, eventLayout, eventResizeZone } from '../../utils/eventDensity';

interface TimelineEventProps {
  event: CalendarEvent;
  top: number;
  height: number;
  subject?: Subject;
  onClick?: (e?: React.MouseEvent) => void;
  onTouchStart?: (e: React.TouchEvent<HTMLElement>) => void;
  onDragStart?: (e: React.MouseEvent) => void;
  onResizeStart?: (e: React.MouseEvent) => void;
  isMobile?: boolean;
  /** Live time range shown while dragging/resizing (ISO strings); defaults to the event's own. */
  displayStart?: string;
  displayEnd?: string;
  /** Horizontal lane for overlapping blocks (see layoutOverlapLanes). */
  lane?: { left: number; width: number; z: number };
  /** The event began the day before / runs on past 24:00: that edge is a
   *  cut, drawn square, and a cut bottom has no resize handle. */
  clippedTop?: boolean;
  clippedBottom?: boolean;
}

export function TimelineEvent({ event, top, height, subject, onClick, onTouchStart, onDragStart, onResizeStart, isMobile = false, lane, displayStart, displayEnd, clippedTop = false, clippedBottom = false }: TimelineEventProps) {
  const plan = event.kind === 'plan';
  const excludedFromStats = event.countInStats === false;
  const statsTitle = excludedFromStats ? translate("Excluded from statistics") : undefined;

  const color = eventFillColor(event, subject, 'var(--color-on-surface-variant)');
  // A block planned from a Checklist task also names the task.
  const taskText = event.taskId && subject ? event.description : undefined;
  const baseName = subject?.name || event.title || translate("Untitled");
  const displayName = taskText ? `${baseName} · ${taskText}` : baseName;
  // Apple-Calendar look: solid muted fill with a brighter spine on the
  // left. Real events mute the subject color; plans keep full fill.
  const fill = eventFillColor(event, subject);
  // Black text, except real events on dark themes, which use white.
  const fgStyle = { color: !plan && isDarkTheme() ? '#fff' : '#000' };

  const mutedFill = `color-mix(in srgb, ${color} 42%, var(--color-surface-dim))`;
  const spineColor = plan ? 'rgb(255 255 255 / 0.28)' : color;

  // Leave a couple of pixels before the event's nominal end so back-to-back
  // events do not visually merge. Every layout decision below is made against
  // the height that is actually painted, not the nominal one.
  // A cut bottom runs to the grid's end: there is no next block to keep clear of.
  const boxHeight = clippedBottom ? Math.max(height, 2) : Math.max(height - 2, 2);
  // Top-aligned whenever the block has room for it; centred only when it does
  // not. Resizing is available at ANY length, so the handle never depends on
  // this decision (that coupling made 1-hour blocks un-resizable).
  const layout = eventLayout(boxHeight, isMobile);

  // Height-adaptive corners: short/compressed boxes get visibly smaller radii,
  // while taller boxes can keep the reference radius. Mobile caps lower.
  const shellRadiusPx = `${Math.max(2, Math.min(isMobile ? 6 : 7, boxHeight / 5))}px`;
  const topRadius = clippedTop ? '0px' : shellRadiusPx;
  const bottomRadius = clippedBottom ? '0px' : shellRadiusPx;
  const spineStyle: React.CSSProperties = {
    backgroundColor: spineColor,
    borderTopLeftRadius: topRadius,
    borderBottomLeftRadius: bottomRadius,
  };

  const baseStyle: React.CSSProperties = {
    top: `${top}px`,
    height: `${boxHeight}px`,
    backgroundColor: plan ? fill : mutedFill,
    borderRadius: `${topRadius} ${topRadius} ${bottomRadius} ${bottomRadius}`,
  };

  const laneStyle: React.CSSProperties | undefined = lane
    ? { left: `${lane.left}%`, width: `calc(${lane.width}% - 6px)`, zIndex: lane.z }
    : undefined;
  const shellStyle: React.CSSProperties = { ...baseStyle, ...laneStyle };

  const shellBase =
    'calendar-event-in absolute overflow-hidden cursor-pointer max-lg:[touch-action:pan-x_pan-y] max-lg:select-none group focus-visible:!outline-2 focus-visible:!outline-primary focus-visible:z-20 ring-1 ring-inset ring-black/30 outline outline-1 outline-white/20';
  const shellClass = lane
    ? `${shellBase} w-auto`
    : `${shellBase} right-[6px] w-[calc(100%-1.25rem)] lg:w-[calc(100%-2.25rem)] ml-auto`;

  const spineClass = 'absolute left-0 top-0 bottom-0 w-[3px]';

  // Grab strip for the bottom resize handle. Rendered for every density: only
  // its geometry adapts to the box height.
  const zone = eventResizeZone(boxHeight, isMobile);
  const resizeHandle = !clippedBottom && canResizeEvent(boxHeight, isMobile) ? (
    <div
      className="absolute left-0 right-0 cursor-ns-resize"
      style={{ bottom: 0, height: `${zone.height}px`, marginBottom: `${zone.offset}px` }}
      onMouseDown={onResizeStart}
    />
  ) : null;

  const timeRange = `${timeFromDate(displayStart ?? event.start)} - ${timeFromDate(displayEnd ?? event.end)}`;

  return (
    <div
      className={shellClass}
      style={shellStyle}
      data-event-id={event.id}
      tabIndex={isMobile ? undefined : 0}
      role="button"
      aria-label={`${displayName}, ${timeRange}`}

      title={statsTitle}
      onClick={onClick}
      onTouchStart={onTouchStart}
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={onDragStart}
    >
      <div className={spineClass} style={spineStyle} />
      <div
        className="flex flex-col items-start h-full pl-3 pr-2 min-w-0"
        style={{
          paddingTop: `${layout.padTop}px`,
          justifyContent: layout.align === 'center' ? 'center' : 'flex-start',
        }}
      >
        <span
          className="font-['Inter'] text-[12px] leading-[16px] max-lg:!text-[12px] max-lg:!leading-[15px] truncate font-semibold tracking-tight min-w-0 max-w-full text-on-surface"
          style={fgStyle}
        >
          {displayName}
        </span>
        {layout.showTime && (
          <span
            className="font-body-sm text-body-sm lg:text-caption !font-normal max-lg:!text-[11px] max-lg:!leading-[14px] text-on-surface-variant tabular-nums truncate max-w-full mt-0.5"
            style={fgStyle}
          >
            {timeRange}
          </span>
        )}
      </div>
      {resizeHandle}
    </div>
  );
}
