import { t as translate } from "../../i18n/language";
import { useSheetExit } from '../../hooks/useSheetExit';
import { useEffect, useRef } from 'react';
import { useEscapeOverlay } from '../../services/overlays';

export type RecurrenceScope = 'single' | 'following';

interface RecurrenceScopeDialogProps {
  mode: 'edit' | 'delete';
  /** Total events in the series (including this one). */
  totalCount: number;
  /** Events this choice would affect excluding this one (following only). */
  followingCount: number;
  onPick: (scope: RecurrenceScope) => void;
  onCancel: () => void;
}

export function RecurrenceScopeDialog({ mode, totalCount, followingCount, onPick, onCancel }: RecurrenceScopeDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  useSheetExit(overlayRef, dialogRef);

  useEscapeOverlay(onCancel);

  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={overlayRef} className="overlay-root z-[110] flex items-center justify-center bg-scrim p-4 animate-fade-in" onClick={onCancel}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'edit' ? translate("Edit recurring event") : translate("Delete recurring event")}
        className="bg-surface-container-lowest rounded-2xl p-6 shadow-elev-3 w-full max-w-md max-h-full overflow-y-auto focus:outline-none animate-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-headline-md text-headline-md lg:text-heading text-on-surface mb-2">
          {mode === 'edit' ? translate("Edit recurring event") : translate("Delete recurring event")}
        </h2>
        <p className="font-body-md text-body-md lg:text-body text-on-surface-variant mb-6">
          {translate("This event repeats (%1 in series). Apply to just this event or to this and all following events?", totalCount)}
        </p>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onPick('single')}
            className="w-full py-2 border border-outline-variant rounded-full font-label-md text-label-md text-on-surface hover:bg-surface-container transition-colors uppercase tracking-widest lg:text-control"
          >
            {translate("Only this event")}
          </button>
          <button
            type="button"
            onClick={() => onPick('following')}
            className="w-full py-2 bg-primary text-on-primary rounded-full font-label-md text-label-md uppercase tracking-widest lg:text-control hover:opacity-90 transition-opacity"
          >
            {translate("This and following")}{followingCount > 0 ? ` (${followingCount + 1})` : ''}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full py-2 font-label-md text-label-md text-on-surface-variant hover:text-on-surface transition-colors uppercase tracking-widest lg:text-control"
          >
            {translate("Cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
