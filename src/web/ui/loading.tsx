import * as React from 'react';
import { clsx as cn } from 'clsx';
import { CircleNotchIcon } from './common-icons';

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const element = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const page = element.current?.closest<HTMLElement>('.secondary-page');
    const shown = performance.now();
    return () => {
      if (!page || performance.now() - shown <= 300) return;
      page.dataset.reveal = 'true';
      setTimeout(() => delete page.dataset.reveal, 700);
    };
  }, []);
  return (
    <div className="loading" ref={element}>
      <span className="loading-ghost" aria-hidden="true">
        {[58, 44, 51].map((width) => (
          <span key={width} className="resource-row">
            <Skeleton className="ghost-icon" />
            <span className="skeleton-lines">
              <Skeleton style={{ width: `${width}%` }} />
              <Skeleton style={{ width: `${width - 20}%` }} />
            </span>
          </span>
        ))}
      </span>
      <span className="loading-label">
        <CircleNotchIcon className="spin" />
        <span>{label}</span>
      </span>
    </div>
  );
}

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span aria-hidden="true" className={cn('skeleton', className)} {...props} />;
}
