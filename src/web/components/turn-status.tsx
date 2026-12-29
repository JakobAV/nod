import { ChatCircleIcon, WarningCircleIcon } from '../ui/icons';
import type { TurnStatus } from '../../shared/contracts';

export const statusLabels: Record<TurnStatus, string> = {
  queued: 'Queued',
  running: 'Working',
  waiting: 'Needs your input',
  succeeded: 'Done',
  failed: 'Could not finish',
  cancelled: 'Stopped',
};

export function StatusIcon({ status }: { status: TurnStatus | 'check' }) {
  if (status === 'waiting') return <ChatCircleIcon aria-hidden="true" />;
  if (status === 'failed' || status === 'check') return <WarningCircleIcon aria-hidden="true" />;
  return null;
}
