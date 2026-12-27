import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { botsChanged, type Bot } from '../lib/bots';
import { toast } from './bot-toast';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Notice } from '../ui/notice';

async function removeBot(id: string) {
  await api(`/api/bots/${id}`, { method: 'DELETE' });
  botsChanged();
}

export function RemoveBotDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await removeBot(bot.id);
      toast(`Removed ${bot.name}`);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="delete-plan-dialog">
        <DialogTitle>Remove {bot.name}?</DialogTitle>
        <DialogDescription>
          Stops its chat and work, and deletes its schedules. Its files and the notes it saved stay.
        </DialogDescription>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="delete-plan-actions">
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Removing…' : 'Remove'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
