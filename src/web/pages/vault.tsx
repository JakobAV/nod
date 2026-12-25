import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import {
  CaretRightIcon,
  CreditCardIcon,
  GlobeIcon,
  TrayArrowDownIcon,
  PlusIcon,
  VaultIcon,
} from '../ui/icons';
import type { VaultListEntry } from '../../shared/contracts';
import { usePageData } from '../hooks/use-page-data';
import { VaultDetails } from '../components/vault-details';
import { VaultSiteAccess } from '../components/vault-site';
import { VaultEntryIcon, VaultSurface } from '../components/vault-surface';
import { formatCardExpiry, VaultItemForm } from '../components/vault-item-form';
import { VaultCardPayments } from '../components/vault-card';
import { VaultImportDialog } from '../components/vault-import-dialog';
import { originLabel } from '../lib/vault-name';
import { clsx as cn } from 'clsx';
import { Loading, Notice, SearchField, Toggle, ToggleGroup } from '../ui/ui';
import './usage.css';
import '../components/vault-details.css';

function subtitle(item: VaultListEntry) {
  if (item.kind === 'card')
    return `${item.brand} •••• ${item.last4} · ${formatCardExpiry(item.expiryMonth, item.expiryYear)}`;
  if (item.unreadable) return 'Can’t be opened';
  return item.username || originLabel(item.origin);
}

function requested() {
  const search =
    window.location.pathname === '/vault' && !window.location.hash ? window.location.search : '';
  return {
    add: search === '?add=login' ? 'login' : search === '?add=card' ? 'card' : null,
    item: /^\?item=([\w-]+)$/.exec(search)?.[1],
  } as const;
}

export function Vault({ hidden = false }: { hidden?: boolean }) {
  const {
    data: entries,
    error: loadError,
    loading,
    refresh,
    update,
  } = usePageData<VaultListEntry[]>('/api/vault');
  const [request] = useState(requested);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<VaultListEntry['kind'] | null>(null);
  const [menu, setMenu] = useState(false);
  const [importing, setImporting] = useState(false);
  const [adding, setAdding] = useState<'login' | 'card' | null>(request.add);
  const [selectedId, setSelectedId] = useState<string | null | undefined>(request.item);
  const [fromUsage, setFromUsage] = useState(request.item);
  const [savingNew, setSavingNew] = useState(false);
  const [chosen, setChosen] = useState(Boolean(request.add || request.item));
  const returnTo = useRef<string | null>(null);
  const newTrigger = useRef<HTMLButtonElement>(null);
  const openingDialog = useRef(false);
  const returnFromImportMenu = useRef(false);
  const items = entries ?? [];
  const empty = Boolean(entries) && !items.length;
  const deferredQuery = useDeferredValue(query);
  const indexed = useMemo(
    () =>
      [...items]
        .sort((a, b) => a.label.localeCompare(b.label))
        .map((item) => ({
          item,
          haystack: [
            item.label,
            subtitle(item),
            item.kind === 'card' ? '' : originLabel(item.origin),
          ]
            .join(' ')
            .toLowerCase(),
        })),
    [items],
  );
  const search = deferredQuery.trim().toLowerCase();
  const visible = useMemo(
    () =>
      indexed
        .filter(
          (entry) =>
            (!kind || entry.item.kind === kind) && (!search || entry.haystack.includes(search)),
        )
        .map((entry) => entry.item),
    [indexed, search, kind],
  );
  const selected = items.find((item) => item.id === selectedId);
  const pageMode = Boolean(adding || selected);
  const backToUsage = Boolean(fromUsage) && selected?.id === fromUsage;

  useEffect(() => {
    if (importing || !returnFromImportMenu.current) return;
    returnFromImportMenu.current = false;
    newTrigger.current?.focus({ preventScroll: true });
  }, [importing]);

  useEffect(() => {
    if (hidden || !window.location.search) return;
    const { add, item } = requested();
    window.history.replaceState(null, '', '/vault');
    if (add) {
      setAdding(add);
      setChosen(true);
    } else if (item) {
      setAdding(null);
      setSelectedId(item);
      setFromUsage(item);
      setChosen(true);
    }
  }, [hidden]);

  useEffect(() => {
    if (pageMode || !returnTo.current) return;
    const id = returnTo.current;
    returnTo.current = null;
    (id === 'new'
      ? newTrigger.current
      : [...document.querySelectorAll<HTMLElement>('[data-vault-item]')].find(
          (item) => item.dataset.vaultItem === id,
        )
    )?.focus();
  }, [pageMode, adding, selectedId]);

  function save(entry: VaultListEntry) {
    update((current) => [entry, ...(current ?? []).filter((value) => value.id !== entry.id)]);
    void refresh();
  }

  function open(item: VaultListEntry) {
    setAdding(null);
    setChosen(true);
    setSelectedId(item.id);
  }

  function closeDetail() {
    if (backToUsage) {
      setChosen(false);
      setSelectedId(null);
      setFromUsage(undefined);
      window.history.back();
      return;
    }
    returnTo.current = selectedId ?? null;
    setChosen(false);
    setSelectedId(null);
  }

  function start(kind: 'login' | 'card') {
    setMenu(false);
    setChosen(true);
    setAdding(kind);
  }

  function closeAdd() {
    if (savingNew) return;
    returnTo.current = 'new';
    setChosen(false);
    setAdding(null);
  }

  function removed(id: string) {
    const entry = entries?.find((value) => value.id === id);
    const remaining =
      entry?.kind === 'login'
        ? entries?.filter(
            (value) => value.id !== id && value.kind === 'login' && value.origin === entry.origin,
          )
        : undefined;
    const next =
      remaining?.find((value) => value.kind === 'login' && !value.unreadable) ?? remaining?.[0];
    update((current) => current?.filter((value) => value.id !== id) ?? current);
    returnTo.current = next?.id ?? 'new';
    setSelectedId(next?.id ?? null);
    void refresh();
  }

  function row(item: VaultListEntry) {
    return (
      <button
        key={item.id}
        type="button"
        className="button button-ghost vault-item"
        data-vault-item={item.id}
        onClick={() => open(item)}
      >
        <span className="vault-item-icon" aria-hidden="true">
          <VaultEntryIcon entry={item} size="lg" />
        </span>
        <span className="vault-item-text">
          <strong>{item.label}</strong>
          <span>{subtitle(item)}</span>
        </span>
        <CaretRightIcon className="vault-item-chevron" aria-hidden="true" />
      </button>
    );
  }

  const detail = adding ? (
    <VaultSurface
      key={`new-${adding}`}
      label={adding === 'card' ? 'New payment card' : 'New login'}
      autoFocus={false}
      onClose={closeAdd}
    >
      <VaultItemForm
        kind={adding}
        onCancel={closeAdd}
        onSavingChange={setSavingNew}
        onSaved={(entry) => {
          setSavingNew(false);
          save(entry);
          setAdding(null);
          setSelectedId(entry.id);
        }}
      />
    </VaultSurface>
  ) : selected ? (
    <VaultDetails
      key={selected.id}
      entry={selected}
      visible={!hidden}
      autoFocus={chosen && selectedId === selected.id}
      backLabel={backToUsage ? 'Usage' : 'Vault'}
      onClose={closeDetail}
      onSaved={(entry) => {
        save(entry);
        setSelectedId(entry.id);
      }}
      onDeleted={removed}
    >
      {() => (
        <>
          {selected.kind === 'login' && <VaultSiteAccess origin={selected.origin} />}
          {selected.kind === 'card' && <VaultCardPayments cardId={selected.id} />}
        </>
      )}
    </VaultDetails>
  ) : null;

  return (
    <div
      className={cn('content-page secondary-page vault-page', pageMode && 'is-detail')}
      hidden={hidden}
    >
      {!pageMode && (
        <header className="page-heading secondary-heading">
          <div className="secondary-heading-actions">
            <ActionMenu
              label="Add to Vault"
              open={menu}
              onOpenChange={(next) => {
                if (next) openingDialog.current = false;
                setMenu(next);
              }}
              contentClassName="vault-new-menu"
              finalFocus={() => !openingDialog.current}
              trigger={
                <button ref={newTrigger} type="button" className="button button-primary button-sm">
                  <PlusIcon aria-hidden="true" />
                  Add
                </button>
              }
            >
              <ActionMenuItem onClick={() => start('login')}>
                <GlobeIcon aria-hidden="true" />
                Login
              </ActionMenuItem>
              <ActionMenuItem onClick={() => start('card')}>
                <CreditCardIcon aria-hidden="true" />
                Payment card
              </ActionMenuItem>
              <ActionMenuItem
                onClick={() => {
                  openingDialog.current = true;
                  returnFromImportMenu.current = true;
                  setMenu(false);
                  setImporting(true);
                }}
              >
                <TrayArrowDownIcon aria-hidden="true" />
                Import passwords
              </ActionMenuItem>
            </ActionMenu>
          </div>
        </header>
      )}
      {loadError && <Notice>{loadError}</Notice>}
      <div className="vault-layout">
        {!pageMode && empty && (
          <div className="vault-empty">
            <VaultIcon size="xl" aria-hidden="true" />
            <p>No logins or cards yet. Add one so Nod can sign in or pay when a task needs it.</p>
          </div>
        )}
        {!pageMode && !empty && (
          <div className="vault-browser">
            <SearchField
              className="vault-search"
              type="search"
              value={query}
              placeholder="Search"
              aria-label="Search logins and cards"
              onChange={(event) => setQuery(event.target.value)}
            />
            <ToggleGroup
              className="filter-chips vault-kinds"
              aria-label="Show one type"
              value={[kind ?? 'all']}
              onValueChange={([value]) => {
                if (value) setKind(value === 'all' ? null : (value as VaultListEntry['kind']));
              }}
            >
              <Toggle value="all" className="filter-chip">
                All
              </Toggle>
              <span className="filter-chips-divider" aria-hidden="true" />
              <Toggle value="login" className="filter-chip">
                Logins
              </Toggle>
              <Toggle value="card" className="filter-chip">
                Payments
              </Toggle>
            </ToggleGroup>
            {!entries ? (
              loading && <Loading label="Opening logins and cards…" />
            ) : visible.length ? (
              <div className="vault-items">{visible.map(row)}</div>
            ) : (
              items.length > 0 && (
                <p className="vault-no-results">
                  {search
                    ? `No items match “${query.trim()}”.`
                    : kind === 'card'
                      ? 'No payment cards yet.'
                      : 'No logins yet.'}
                </p>
              )
            )}
          </div>
        )}
        {detail && <div className="vault-detail-column">{detail}</div>}
      </div>
      <VaultImportDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={() => void refresh()}
      />
    </div>
  );
}
