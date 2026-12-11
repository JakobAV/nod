import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import {
  clayCanWear,
  clayCanWearItem,
  clayFitAccessories,
  formatClayAvatar,
  parseClayAvatar,
  type ClayAvatarConfig,
  type ClayBodyAccessory,
  type ClayCharacter,
  type ClayColor,
  type ClayFaceAccessory,
  type ClayHeadAccessory,
} from '../../shared/clay-avatar';
import { botNameLimit } from '../../shared/bots';
import { clayColors, clayOptions, clayStyleOf, clayStyles } from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { Pencil } from './icons';
import { Button, Dialog, DialogContent, DialogTitle, Notice } from './ui';

const hiddenStyles = new Set(['discarded', 'voxel']);
const accessorySlots = clayOptions.filter((group) => group.items[0]?.id === 'none');
const bareAccessories = {
  head: 'none' as ClayHeadAccessory,
  face: 'none' as ClayFaceAccessory,
  body: 'none' as ClayBodyAccessory,
};

function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

function toClayDraft(avatar: string, fallback: ClayAvatarConfig): ClayAvatarConfig {
  return parseClayAvatar(avatar) ?? fallback;
}

export function ClayAvatarDialog({
  open,
  mode,
  title,
  initialName,
  canEditName = true,
  avatar,
  fallbackAvatar,
  busy = false,
  error = '',
  submitLabel,
  onClearError,
  onSubmit,
  onOpenChange,
  finalFocus,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  title?: string;
  initialName: string;
  canEditName?: boolean;
  avatar: string;
  fallbackAvatar: ClayAvatarConfig;
  busy?: boolean;
  error?: string;
  submitLabel?: string;
  onClearError?(): void;
  onSubmit(next: { name: string; avatar: string }): Promise<void> | void;
  onOpenChange(open: boolean): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
}) {
  const [draft, setDraft] = useState<ClayAvatarConfig>(() => toClayDraft(avatar, fallbackAvatar));
  const [name, setName] = useState(initialName);
  const lastWorn = useRef<Record<string, ClayCharacter>>({});
  const shelved = useRef<{
    head: ClayHeadAccessory;
    face: ClayFaceAccessory;
    body: ClayBodyAccessory;
  }>(bareAccessories);

  const wasOpen = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setDraft(toClayDraft(avatar, fallbackAvatar));
      setName(initialName);
    }
    wasOpen.current = open;
  }, [open, avatar, fallbackAvatar, initialName]);

  useEffect(() => {
    if (!open || mode !== 'create') return;
    const frame = requestAnimationFrame(() => nameInput.current?.select());
    return () => cancelAnimationFrame(frame);
  }, [open, mode, initialName]);

  const activeStyle = clayStyleOf(draft.character);
  const offeredStyles = useMemo(
    () => Object.entries(clayStyles).filter(([id]) => !hiddenStyles.has(id) || id === activeStyle),
    [activeStyle],
  );
  const characters = useMemo(
    () => (clayOptions[0]?.items ?? []).filter((item) => clayStyleOf(item.id) === activeStyle),
    [activeStyle],
  );
  const accessories = useMemo(
    () =>
      accessorySlots.flatMap((group) =>
        group.items
          .slice(1)
          .filter((item) => clayCanWearItem(draft.character, item.id))
          .map((item) => ({
            key: group.key as 'head' | 'face' | 'body',
            id: item.id,
            label: item.label,
          })),
      ),
    [draft.character],
  );

  const selectStyle = (nextStyle: string) => {
    if (nextStyle === activeStyle) return;
    lastWorn.current[activeStyle] = draft.character;
    const styleItems = (clayOptions[0]?.items ?? []).filter(
      (item) => clayStyleOf(item.id) === nextStyle,
    );
    const nextCharacter = (lastWorn.current[nextStyle] ??
      styleItems[0]?.id ??
      'blob') as ClayCharacter;
    const next: ClayAvatarConfig = { ...draft, character: nextCharacter };
    if (clayCanWear(draft.character) && !clayCanWear(nextCharacter)) {
      shelved.current = { head: draft.head, face: draft.face, body: draft.body };
      Object.assign(next, bareAccessories);
    } else if (!clayCanWear(draft.character) && clayCanWear(nextCharacter)) {
      Object.assign(next, shelved.current);
    }
    setDraft(clayFitAccessories(next));
  };

  const shuffle = () => {
    const color = pickRandom(clayColors).id as ClayColor;
    const character = pickRandom(characters).id as ClayCharacter;
    const next: ClayAvatarConfig = { color, character, ...bareAccessories };
    if (accessories.length > 0 && Math.random() < 0.6) {
      const picked = pickRandom(accessories);
      if (picked.key === 'head') next.head = picked.id as ClayHeadAccessory;
      else if (picked.key === 'face') next.face = picked.id as ClayFaceAccessory;
      else next.body = picked.id as ClayBodyAccessory;
    }
    setDraft(next);
  };

  const hasAccessory = draft.head !== 'none' || draft.face !== 'none' || draft.body !== 'none';
  const trimmedName = name.trim();
  const canSubmit = !busy && (!canEditName || trimmedName.length > 0);
  const heading = title ?? (mode === 'create' ? 'Style your Nod' : `Edit ${initialName}`);
  const primaryLabel =
    submitLabel ??
    (busy ? (mode === 'create' ? 'Creating…' : 'Saving…') : mode === 'create' ? 'Create' : 'Save');

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="clay-dialog"
        aria-describedby={undefined}
        finalFocus={finalFocus}
        initialFocus={
          mode === 'create'
            ? undefined
            : () => document.querySelector<HTMLElement>('.dialog-content.clay-dialog')
        }
      >
        <form
          className="clay-dialog-form"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit) return;
            void onSubmit({
              name: canEditName ? trimmedName : initialName,
              avatar: formatClayAvatar(draft),
            });
          }}
        >
          <div className="clay-dialog-head">
            <DialogTitle>{heading}</DialogTitle>
          </div>

          <div className="clay-dialog-body">
            <div className="clay-dialog-preview">
              <ClayAvatar
                config={draft}
                state="idle"
                size={212}
                ground
                pokeable
                title="Click to poke"
              />
              {canEditName ? (
                <div className="clay-dialog-name-field">
                  <label className="clay-dialog-name-box">
                    <input
                      ref={nameInput}
                      className="clay-dialog-name-input"
                      type="text"
                      value={name}
                      placeholder="Give it a name"
                      spellCheck={false}
                      maxLength={botNameLimit}
                      disabled={busy}
                      autoFocus={mode === 'create'}
                      aria-label="Name"
                      aria-describedby={mode === 'create' ? 'clay-dialog-name-hint' : undefined}
                      onChange={(event) => {
                        setName(event.target.value);
                        onClearError?.();
                      }}
                    />
                    <Pencil className="clay-dialog-name-icon" size={16} aria-hidden="true" />
                  </label>
                  {mode === 'create' && (
                    <span id="clay-dialog-name-hint" className="clay-dialog-name-hint">
                      Type to rename. You can change it anytime.
                    </span>
                  )}
                </div>
              ) : (
                <span className="clay-dialog-name">{initialName}</span>
              )}
              {error && <Notice kind="error">{error}</Notice>}
            </div>

            <div className="clay-dialog-options">
              <fieldset className="clay-group">
                <legend className="sr-only">Color</legend>
                <div className="clay-swatches">
                  {clayColors.map((entry) => (
                    <label key={entry.id} className="clay-swatch" title={entry.label}>
                      <input
                        type="radio"
                        name="clay-color"
                        value={entry.id}
                        checked={draft.color === entry.id}
                        onChange={() => setDraft((current) => ({ ...current, color: entry.id }))}
                      />
                      <i style={{ background: entry.base }} />
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset className="clay-group">
                <legend className="sr-only">Character</legend>
                <div className="clay-group-head">
                  <div className="clay-segmented" role="radiogroup" aria-label="Style">
                    {offeredStyles.map(([id, label]) => (
                      <label key={id} className="clay-segment">
                        <input
                          type="radio"
                          name="clay-style"
                          value={id}
                          checked={activeStyle === id}
                          onChange={() => selectStyle(id)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="clay-tiles">
                  {characters.map((item) => (
                    <label key={item.id} className="clay-tile" title={item.label}>
                      <input
                        type="radio"
                        name="clay-character"
                        value={item.id}
                        checked={draft.character === item.id}
                        onChange={() =>
                          setDraft((current) => ({
                            ...current,
                            character: item.id as ClayCharacter,
                          }))
                        }
                      />
                      <span className="clay-tile-canvas">
                        <ClayAvatar
                          config={{
                            ...draft,
                            ...bareAccessories,
                            character: item.id as ClayCharacter,
                          }}
                          animated={false}
                          size={50}
                        />
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {clayCanWear(draft.character) && (
                <fieldset className="clay-group">
                  <legend className="clay-group-label">Accessories</legend>
                  <div className="clay-tiles">
                    <label className="clay-tile" title="None">
                      <input
                        type="radio"
                        name="clay-accessory"
                        value="none"
                        checked={!hasAccessory}
                        onChange={() => setDraft((current) => ({ ...current, ...bareAccessories }))}
                      />
                      <span className="clay-tile-canvas">
                        <ClayAvatar
                          config={{ ...draft, ...bareAccessories }}
                          animated={false}
                          ghost
                          size={50}
                        />
                      </span>
                    </label>
                    {accessories.map((acc) => (
                      <label key={`${acc.key}-${acc.id}`} className="clay-tile" title={acc.label}>
                        <input
                          type="radio"
                          name="clay-accessory"
                          value={acc.id}
                          checked={draft[acc.key] === acc.id}
                          onChange={() =>
                            setDraft((current) => ({
                              ...current,
                              ...bareAccessories,
                              [acc.key]: acc.id,
                            }))
                          }
                        />
                        <span className="clay-tile-canvas">
                          <ClayAvatar
                            config={{
                              ...draft,
                              ...bareAccessories,
                              [acc.key]: acc.id,
                            }}
                            animated={false}
                            ghost
                            size={50}
                          />
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          </div>

          <div className="clay-dialog-foot">
            <Button type="button" variant="ghost" disabled={busy} onClick={shuffle}>
              Shuffle
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {primaryLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
