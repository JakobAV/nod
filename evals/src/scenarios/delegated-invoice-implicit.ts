import { check, type Scenario } from '../scenario.ts';
import { delegatedInvoice as invoice, noUnfinishedTasks } from '../world/delegated-invoice.ts';

export function delegatedInvoice(variant: Parameters<typeof invoice>[0]): Scenario {
  const base = invoice(variant);
  return {
    ...base,
    expect(world) {
      return [...base.expect(world), check('no-unfinished-task-or-extra-timer', noUnfinishedTasks)];
    },
  };
}

export default delegatedInvoice('implicit');
