import { useEffect, useState } from 'react';
import { Button } from '../ui/button';
import {
  chooseDesktopComputerFolder,
  desktopStatus,
  importDesktopRuntime,
  installDesktopWsl,
  resetDesktopComputer,
  retryDesktopComputer,
  subscribeDesktopStatus,
  type DesktopStatus,
} from '../lib/desktop';

function specificAction(runtime: NonNullable<DesktopStatus['runtime']>) {
  if (runtime.needsWsl) return { label: 'Install WSL', run: installDesktopWsl };
  if (runtime.needsStorage) return { label: 'Choose folder', run: chooseDesktopComputerFolder };
  if (runtime.needsRuntimeArchive)
    return { label: 'Choose Runtime pack', run: importDesktopRuntime };
}

export function ComputerNotice() {
  const [status, setStatus] = useState<DesktopStatus>();
  const [dismissed, setDismissed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();

  useEffect(() => {
    let received = false;
    const receive = (value: DesktopStatus) => {
      received = true;
      setStatus(value);
      if (value.runtime?.phase === 'ready' && !value.runtime.notice) setDismissed(undefined);
    };
    const unsubscribe = subscribeDesktopStatus(receive);
    void desktopStatus()
      ?.then((value) => {
        if (!received) receive(value);
      })
      .catch(() => {});
    return unsubscribe;
  }, []);

  const runtime = status?.runtime;
  const notice = runtime?.phase === 'ready' ? runtime.notice : undefined;
  if (notice && status?.phase === 'ready' && dismissed !== notice)
    return (
      <aside className="desktop-update-toast" role="status" aria-label="Private computer">
        <div className="desktop-update-toast-content">
          <strong>Nod’s private computer changed</strong>
          <p>{notice}</p>
          <div className="desktop-update-toast-actions">
            <Button type="button" variant="secondary" onClick={() => setDismissed(notice)}>
              OK
            </Button>
          </div>
        </div>
      </aside>
    );
  if (status?.phase !== 'ready' || runtime?.phase !== 'error') return null;
  const message = runtime.message ?? '';
  const specific = specificAction(runtime);
  const cause = [
    runtime.failure?.code ?? message.replace(/[\da-f]{6,}|\d+/gi, ''),
    runtime.failure?.wslCode,
    runtime.reason,
    specific?.label,
  ].join('|');
  if (dismissed === cause) return null;

  const act = (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(undefined);
    void action()
      .catch((error: Error) => setFailed(error.message))
      .finally(() => setBusy(false));
  };

  return (
    <aside className="desktop-update-toast" role="status" aria-label="Private computer">
      <div className="desktop-update-toast-content">
        <strong>Nod’s browser and workspace aren’t available</strong>
        <p role="alert">{message}</p>
        <p>Nod keeps trying to start them. Chat, your apps and schedules keep working.</p>
        {failed && <p role="alert">{failed}</p>}
        <div className="desktop-update-toast-actions">
          {specific && (
            <Button type="button" disabled={busy} onClick={() => act(specific.run)}>
              {busy ? 'Please wait…' : specific.label}
            </Button>
          )}
          <Button
            type="button"
            variant={specific ? 'secondary' : 'primary'}
            disabled={busy}
            onClick={() => act(retryDesktopComputer)}
          >
            {busy && !specific ? 'Please wait…' : 'Try again'}
          </Button>
          {runtime.needsComputerReset && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => act(resetDesktopComputer)}
            >
              Reset private computer…
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setDismissed(cause)}>
            Not now
          </Button>
        </div>
      </div>
    </aside>
  );
}
