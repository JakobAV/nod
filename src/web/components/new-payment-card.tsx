import { useState } from 'react';
import { vaultListSchema } from '../../shared/vault-entries';
import { pageDataCache } from '../lib/page-data-cache';
import { Button } from '../ui/button';
import { CheckIcon } from '../ui/common-icons';
import { VaultItemForm } from './vault-item-form';

export function NewPaymentCard({ onClose }: { onClose(): void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="private-entry-card">
      {saved ? (
        <div className="credential-complete" role="status">
          <div className="success-mark">
            <CheckIcon size="lg" />
          </div>
          <h2>Card saved</h2>
          <p>Return to chat to continue. Each payment still needs your approval.</p>
          <Button onClick={onClose}>Back to chat</Button>
        </div>
      ) : (
        <VaultItemForm
          kind="card"
          onCancel={onClose}
          onSaved={(entry) => {
            pageDataCache.update(
              '/api/vault',
              (current) => [entry, ...(current ?? []).filter((value) => value.id !== entry.id)],
              vaultListSchema,
            );
            setSaved(true);
          }}
        />
      )}
    </div>
  );
}
