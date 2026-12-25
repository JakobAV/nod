import { useState } from 'react';
import { ArrowCounterClockwiseIcon } from '../ui/common-icons';
import {
  AlertDialog,
  AlertDialogTrigger,
  Button,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
} from '../ui/ui';
import { Tooltip } from '../ui/tooltip';
import { errorMessage } from '../lib/api';

export function ResetChat({ onReset }: { onReset(): Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function reset() {
    setBusy(true);
    setError('');
    try {
      await onReset();
      setOpen(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={(value) => !busy && setOpen(value)}>
      <Tooltip content="Reset chat">
        <AlertDialogTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              aria-label="Reset chat"
              onClick={() => setError('')}
            />
          }
        >
          <ArrowCounterClockwiseIcon size="nav" />
        </AlertDialogTrigger>
      </Tooltip>
      <DialogContent className="delete-plan-dialog">
        <DialogTitle>Reset chat?</DialogTitle>
        <DialogDescription>
          Starts an empty chat and forgets every memory note and learned skill.
          <span>
            Running work stops. Past tasks, files, connected accounts, schedules and settings stay.
            Dev mode only.
          </span>
        </DialogDescription>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="delete-plan-actions">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void reset()}>
            {busy ? 'Resetting…' : 'Reset chat'}
          </Button>
        </div>
      </DialogContent>
    </AlertDialog>
  );
}
