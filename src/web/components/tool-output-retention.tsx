import { useState } from 'react';
import { Button } from '../ui/button';
import {
  AlertDialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '../ui/dialog';
import { Notice } from '../ui/notice';
import Select, { type SelectOption } from '../ui/select';
import { SettingRow } from '../ui/setting-row';
import { errorMessage } from '../lib/api';
import type { ToolOutputRetentionDays } from '../../shared/account';

const choices: readonly SelectOption<`${ToolOutputRetentionDays}`>[] = [
  { value: '0', label: 'Never' },
  { value: '7', label: 'After 7 days' },
  { value: '30', label: 'After 30 days' },
  { value: '90', label: 'After 90 days' },
];

export function ToolOutputRetention({
  days,
  disabled,
  onSave,
}: {
  days: ToolOutputRetentionDays;
  disabled: boolean;
  onSave(days: ToolOutputRetentionDays): Promise<unknown>;
}) {
  const [next, setNext] = useState(days);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(value: ToolOutputRetentionDays) {
    setBusy(true);
    setError('');
    try {
      await onSave(value);
      setConfirming(false);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function choose(value: ToolOutputRetentionDays) {
    if (value === days) return;
    setNext(value);
    setError('');
    if (value > 0 && (days === 0 || value < days)) setConfirming(true);
    else void save(value);
  }

  function cancel() {
    if (busy) return;
    setConfirming(false);
    setError('');
  }

  return (
    <section className="account-region">
      <SettingRow
        label="Automatically delete tool outputs"
        description="Choose how long to keep saved tool outputs. This won't affect your conversations or memory."
      >
        <Select
          options={choices}
          value={`${days}`}
          disabled={disabled || busy}
          aria-label="Automatically delete tool outputs"
          onValueChange={(value) => choose(Number(value) as ToolOutputRetentionDays)}
        />
      </SettingRow>
      {error && !confirming && <Notice onDismiss={() => setError('')}>{error}</Notice>}
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) cancel();
        }}
      >
        <DialogContent>
          <DialogTitle>Delete older tool outputs?</DialogTitle>
          <DialogDescription>
            Nod will start permanently deleting saved tool outputs older than {next} days, including
            existing ones. It keeps any that a chat still needs. This can’t be undone.
          </DialogDescription>
          {error && <Notice>{error}</Notice>}
          <DialogActions>
            <Button variant="ghost" disabled={busy} onClick={cancel}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void save(next)}>
              {busy ? 'Saving…' : 'Delete outputs'}
            </Button>
          </DialogActions>
        </DialogContent>
      </AlertDialog>
    </section>
  );
}
