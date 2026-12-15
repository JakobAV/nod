import type { ComponentProps } from 'react';
import { SetupProgress } from '../../src/web/components/setup-progress';

export function Progress({
  updating,
  onConnect,
  children,
  ...content
}: ComponentProps<typeof SetupProgress> & { updating?: boolean; onConnect?(): void }) {
  return (
    <>
      <div className="titlebar" aria-hidden="true" />
      <SetupProgress
        {...content}
        footer={
          !updating && (
            <button className="server-entry" type="button" onClick={onConnect}>
              Connect to a server
            </button>
          )
        }
      >
        {!updating && <>{children}</>}
      </SetupProgress>
    </>
  );
}
