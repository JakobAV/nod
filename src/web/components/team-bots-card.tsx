import { useEffect, useRef, useState } from 'react';
import { Bell, Check, X } from './icons';
import { Tooltip } from './tooltip';
import { Button } from './ui';
import { captureAnalytics } from '../lib/analytics';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import { errorMessage } from '../lib/api';

type Location = 'sidebar' | 'sidebar_popover' | 'mobile_menu';

function MoreNodsMark({ className }: { className?: string }) {
  return (
    <span className={`team-bots-mark${className ? ` ${className}` : ''}`} aria-hidden="true">
      <svg viewBox="0 0 38 26" fill="none">
        <g className="team-bots-mark-back">
          <circle cx="24.5" cy="15" r="7.5" stroke="currentColor" strokeWidth="2.8" />
          <circle cx="31.5" cy="7.5" r="2.8" fill="var(--brand-pink)" />
        </g>
        <g className="team-bots-mark-front">
          <circle cx="13" cy="15" r="10.2" fill="var(--team-bots-mark-bg, var(--surface))" />
          <circle cx="13" cy="15" r="7.5" stroke="currentColor" strokeWidth="3" />
          <circle
            cx="20"
            cy="7.5"
            r="3"
            fill="var(--brand-pink)"
            stroke="var(--team-bots-mark-bg, var(--surface))"
            strokeWidth="1.75"
            paintOrder="stroke"
          />
        </g>
      </svg>
    </span>
  );
}

export function TeamBotsCard({
  notified,
  location,
  onNotify,
  onDismiss,
}: {
  notified: boolean;
  location: Location;
  onNotify(): Promise<void>;
  onDismiss(): Promise<void>;
}) {
  const [busy, setBusy] = useState<'notify' | 'dismiss' | null>(null);
  const [error, setError] = useState('');
  const viewRef = useAnalyticsView<HTMLElement, 'team_bots_card_viewed'>(
    'team_bots_card_viewed',
    { location },
    `team-bots-card:${location}`,
  );
  return (
    <section className="team-bots-card" aria-label="More assistants coming soon" ref={viewRef}>
      <div className="team-bots-head">
        <span className="team-bots-meta">
          <MoreNodsMark className="team-bots-mark-card" />
          <span className="team-bots-badge">Coming soon</span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="team-bots-dismiss"
          aria-label="Dismiss"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('dismiss');
            setError('');
            try {
              await onDismiss();
              captureAnalytics('team_bots_card_dismissed', { location });
            } catch (cause) {
              setError(errorMessage(cause));
              setBusy(null);
            }
          }}
        >
          <X size={14} aria-hidden="true" />
        </Button>
      </div>
      <div className="team-bots-body">
        <p className="team-bots-title">More assistants</p>
        <p className="team-bots-copy">Create extra assistants for different jobs.</p>
      </div>
      {notified ? (
        <p className="team-bots-done" role="status">
          <Check size={14} aria-hidden="true" />
          <span>We’ll let you know</span>
        </p>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="team-bots-notify"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('notify');
            setError('');
            try {
              await onNotify();
              captureAnalytics('team_bots_notify_clicked', { location });
            } catch (cause) {
              setError(errorMessage(cause));
            } finally {
              setBusy(null);
            }
          }}
        >
          <Bell size={14} aria-hidden="true" />
          <span>{busy === 'notify' ? 'Saving…' : 'Notify me'}</span>
        </Button>
      )}
      {error && (
        <p className="team-bots-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function SidebarTeamBots({
  collapsed = false,
  notified,
  dismissed,
  onNotify,
  onDismiss,
}: {
  collapsed?: boolean;
  notified: boolean;
  dismissed: boolean;
  onNotify(): Promise<void>;
  onDismiss(): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setOpen(false);
  }, [collapsed]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    const resize = () => {
      if (wrap.current && window.getComputedStyle(wrap.current).display === 'none') setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  if (dismissed) return null;
  const dismiss = async () => {
    await onDismiss();
    setOpen(false);
  };
  return (
    <>
      <div className="team-bots-expanded">
        <TeamBotsCard
          notified={notified}
          location="sidebar"
          onNotify={onNotify}
          onDismiss={dismiss}
        />
      </div>
      <div className="team-bots-rail" ref={wrap}>
        <Tooltip
          content={
            notified ? 'More assistants · We’ll let you know' : 'More assistants · Coming soon'
          }
          side="right"
        >
          <button
            type="button"
            ref={trigger}
            className="team-bots-rail-button"
            aria-label="More assistants coming soon"
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen((value) => !value)}
          >
            <MoreNodsMark className="team-bots-mark-rail" />
          </button>
        </Tooltip>
        {open && (
          <div className="team-bots-popover" role="dialog" aria-label="More assistants coming soon">
            <TeamBotsCard
              notified={notified}
              location="sidebar_popover"
              onNotify={onNotify}
              onDismiss={dismiss}
            />
          </div>
        )}
      </div>
    </>
  );
}
