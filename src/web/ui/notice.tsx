import type { ReactNode } from 'react';
import { clsx as cn } from 'clsx';
import { Button } from './button';
import { XIcon } from './core-icons';

export function Notice({
  children,
  kind = 'error',
  onDismiss,
}: {
  children: ReactNode;
  kind?: 'error' | 'info' | 'success';
  onDismiss?(): void;
}) {
  return (
    <div
      className={cn('notice', `notice-${kind}`, onDismiss && 'notice-dismissible')}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          square
          className="notice-dismiss"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          <XIcon aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
