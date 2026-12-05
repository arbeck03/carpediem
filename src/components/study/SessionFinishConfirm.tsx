import { t as translate } from "../../i18n/language";
import { useEffect, useRef } from 'react';
import { formatTimerDuration } from '../../utils/time';
import { useEscapeOverlay } from '../../services/overlays';

interface SessionFinishConfirmProps {
  subjectName: string;
  /** Focus ms so far, shown so the user sees what will be recorded. */
  elapsed: number;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * "End this session?" — asked when F is pressed while a session runs, so a
 * stray keypress cannot close the session by accident. The confirm button is
 * focused on open: Enter ends the session, Escape keeps it running.
 */
export function SessionFinishConfirm({ subjectName, elapsed, onConfirm, onCancel }: SessionFinishConfirmProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEscapeOverlay(onCancel);

  useEffect(() => {
    confirmRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="overlay-root z-[110] flex items-center justify-center bg-scrim p-4 animate-fade-in" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-label={translate("End session")}
        className="bg-surface-container-lowest rounded-2xl p-6 shadow-elev-3 w-full max-w-md max-h-full overflow-y-auto animate-pop-in"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-headline-md text-headline-md lg:text-heading text-on-surface mb-2">{translate("End session?")}</h2>
        <p className="font-body-md text-body-md lg:text-body text-on-surface-variant mb-6">
          {translate("End the %1 session? %2 will be saved to the calendar.", subjectName, formatTimerDuration(elapsed))}
        </p>

        <div className="flex flex-col gap-2">
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            className="w-full py-2 rounded-full bg-error-container text-on-error-container font-label-md text-label-md lg:text-control uppercase tracking-widest hover:opacity-90 transition-opacity"
          >
            {translate("End session")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full py-2 font-label-md text-label-md lg:text-control text-on-surface-variant hover:text-on-surface transition-colors uppercase tracking-widest"
          >
            {translate("Cancel")}
          </button>
        </div>
      </div>
    </div>
  );
}
