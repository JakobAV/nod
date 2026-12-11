import {
  Suspense,
  createContext,
  lazy,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { botEmojis, botInstructionsLimit, botNameLimit, pickBotName } from '../../shared/bots';
import { defaultNodClayAvatar, parseClayAvatar, pickBotClayAvatar } from '../../shared/clay-avatar';
import { api, errorMessage } from '../lib/api';
import { botActivity, botLine, botPath, type Bot } from '../lib/bots';
import { clayAvailable, clayRoles, useClayAvailable } from '../lib/clay-avatar';
import { useDateFormat } from '../lib/date-format';
import { ChevronRight, LoaderCircle, Pencil, Plus, Settings, X } from './icons';
import { Tooltip } from './tooltip';
import { NodModelName, BotModel } from './model-choices';
import { NodAvatar, BotAvatar } from './bot-avatar';
import { ClayAvatarDialog } from './clay-avatar-dialog';
import { LiveLine } from './live-line';
import { sidebarItems } from '../lib/navigation';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Loading,
  Notice,
} from './ui';
import { EmojiCatalog } from './emoji-picker';
import { Tabs } from './tabs';
import { PanelWork, sortSchedules, sortWork, type WorkView } from './bot-work';
import { usePageData } from '../hooks/use-page-data';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';

const WorkDialog = lazy(() => import('./work-dialog'));

function plain(event: MouseEvent) {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
}

export function toast(text: string) {
  window.dispatchEvent(new CustomEvent('nod:toast', { detail: text }));
}

export function Toasts() {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (event: Event) => {
      setText((event as CustomEvent<string>).detail);
      setOpen(true);
      clearTimeout(timer);
      timer = setTimeout(() => setOpen(false), 2400);
    };
    window.addEventListener('nod:toast', show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('nod:toast', show);
    };
  }, []);
  return text ? (
    <div
      className="bot-toast"
      role="status"
      data-open={open || undefined}
      onTransitionEnd={(event) => {
        if (!open && event.propertyName === 'opacity') setText('');
      }}
    >
      {text}
    </div>
  ) : null;
}

const botsChanged = () => window.dispatchEvent(new Event('nod:bots-changed'));

async function changeBot(id: string, body: object) {
  const result = await api<Bot>(`/api/bots/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  botsChanged();
  return result;
}

export function newBot() {
  window.dispatchEvent(new Event('nod:new-bot'));
}

async function removeBot(id: string) {
  await api(`/api/bots/${id}`, { method: 'DELETE' });
  botsChanged();
}

function ContextMenu({
  bot,
  point,
  onClose,
  onEdit,
  onRemove,
}: {
  bot: Bot;
  point: { x: number; y: number };
  onClose(): void;
  onEdit(): void;
  onRemove(): void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(point);
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    setPosition({
      x: Math.min(point.x, window.innerWidth - element.offsetWidth - 8),
      y: Math.min(point.y, window.innerHeight - element.offsetHeight - 8),
    });
    element.querySelector<HTMLButtonElement>('button')?.focus();
  }, [point]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) onClose();
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  return createPortal(
    <div
      ref={menu}
      className="bot-context"
      role="menu"
      aria-label={`${bot.name} options`}
      style={{ left: position.x, top: position.y }}
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          onEdit();
        }}
      >
        Edit nod
      </button>
      <button
        type="button"
        role="menuitem"
        className="danger"
        onClick={() => {
          onClose();
          onRemove();
        }}
      >
        Remove {bot.name}
      </button>
    </div>,
    document.body,
  );
}

const navBleed = 1.4;

function dotColor(avatar: string) {
  const clay = avatar ? parseClayAvatar(avatar) : defaultNodClayAvatar;
  return clay ? { ['--bot-dot' as string]: clayRoles(clay.color).base } : undefined;
}

function BotScroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const update = useRef<(show: boolean) => void>(() => {});
  useEffect(() => {
    const scroller = box.current;
    const bar = thumb.current;
    if (!scroller || !bar) return;
    let hide: number | undefined;
    update.current = (show) => {
      const { scrollTop, clientHeight } = scroller;
      const content = scroller.firstElementChild;
      const scrollHeight =
        content instanceof HTMLElement ? content.offsetHeight : scroller.scrollHeight;
      const range = scrollHeight - clientHeight;
      scroller.toggleAttribute('data-above', scrollTop > 1);
      scroller.toggleAttribute('data-below', scrollTop < range - 1);
      bar.hidden = range <= 1;
      if (range <= 1) return;
      const size = Math.max(24, (clientHeight * clientHeight) / scrollHeight);
      bar.style.height = `${size}px`;
      bar.style.transform = `translateY(${(scrollTop / range) * (clientHeight - size)}px)`;
      if (!show) return;
      bar.toggleAttribute('data-active', true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => bar.toggleAttribute('data-active', false), 900);
    };
    const scroll = () => update.current(true);
    const observer = new ResizeObserver(() => update.current(false));
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    scroller.addEventListener('scroll', scroll, { passive: true });
    update.current(false);
    return () => {
      window.clearTimeout(hide);
      observer.disconnect();
      scroller.removeEventListener('scroll', scroll);
    };
  }, []);
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const scroller = box.current;
    if (!scroller || event.button !== 0) return;
    event.preventDefault();
    const bar = event.currentTarget;
    bar.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startTop = scroller.scrollTop;
    const ratio =
      (scroller.scrollHeight - scroller.clientHeight) /
      Math.max(1, scroller.clientHeight - bar.offsetHeight);
    bar.toggleAttribute('data-dragging', true);
    const move = (next: PointerEvent) => {
      scroller.scrollTop = startTop + (next.clientY - startY) * ratio;
    };
    const stop = () => {
      bar.toggleAttribute('data-dragging', false);
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', stop);
      bar.removeEventListener('pointercancel', stop);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', stop);
    bar.addEventListener('pointercancel', stop);
  };
  return (
    <div className="bot-scroll">
      <div ref={box} className="bot-scroller">
        {children}
      </div>
      <div ref={thumb} className="bot-thumb" aria-hidden="true" hidden onPointerDown={drag} />
    </div>
  );
}

function EditBotDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const available = useClayAvailable();
  const [open, setOpen] = useState(true);
  const [name, setName] = useState(bot.name);
  const [avatar, setAvatar] = useState(bot.avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(nextName: string, nextAvatar: string) {
    const trimmed = nextName.trim();
    if (busy || !trimmed) return;
    const change = {
      ...(trimmed !== bot.name && { name: trimmed }),
      ...(nextAvatar !== bot.avatar && { avatar: nextAvatar }),
    };
    if (!Object.keys(change).length) {
      setOpen(false);
      onClose();
      return;
    }
    setBusy(true);
    setError('');
    try {
      await changeBot(bot.id, change);
      toast(`Saved ${trimmed}`);
      setOpen(false);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (available) {
    return (
      <ClayAvatarDialog
        open={open}
        mode="edit"
        initialName={name}
        avatar={avatar}
        fallbackAvatar={parseClayAvatar(avatar) ?? defaultNodClayAvatar}
        busy={busy}
        error={error}
        onClearError={() => setError('')}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) onClose();
        }}
        onSubmit={({ name: nextName, avatar: nextAvatar }) => save(nextName, nextAvatar)}
      />
    );
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) onClose();
      }}
    >
      <DialogContent className="new-bot-dialog" aria-describedby={undefined}>
        <DialogTitle>Edit {bot.name}</DialogTitle>
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void save(name, avatar);
          }}
        >
          <div className="new-bot-identity">
            <AvatarField name={name.trim() || bot.name} avatar={avatar} onPick={setAvatar} />
            <Input
              aria-label="Name"
              placeholder="Name"
              value={name}
              maxLength={botNameLimit}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveBotDialog({
  bot,
  onClose,
  onRemoved,
}: {
  bot: Bot;
  onClose(): void;
  onRemoved(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function remove() {
    setBusy(true);
    setError('');
    try {
      await removeBot(bot.id);
      toast(`Removed ${bot.name}`);
      onRemoved();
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
          Stops its chat and work, and deletes its schedules and memory. Its files stay in the
          workspace.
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

const sidebarFootPaths = new Set(['/apps', '/channels', '/artifacts']);

export function BotNav({
  bots,
  activity,
  activeId,
  mainActive,
  nodLine,
  nodUnread,
  nodWorking,
  path,
  settingsActive,
  unread,
  onNavigate,
  onSettings,
  rail = false,
}: {
  bots: Bot[];
  activity?: Activity[];
  activeId?: string;
  mainActive: boolean;
  nodLine: string;
  nodUnread: boolean;
  nodWorking: boolean;
  path: string;
  settingsActive: boolean;
  unread(bot: Bot): boolean;
  onNavigate(path: string): void;
  onSettings(): void;
  rail?: boolean;
}) {
  const known = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ bot: Bot; point: { x: number; y: number } }>();
  const [editing, setEditing] = useState<Bot>();
  const [removing, setRemoving] = useState<Bot>();
  const ids = bots.map((bot) => bot.id).join();
  const list = useRef<HTMLUListElement>(null);
  const rowTops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const rows = [
      ...(list.current?.querySelectorAll<HTMLElement>(':scope > li[data-bot-id]') ?? []),
    ];
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tops = new Map<string, number>();
    for (const row of rows) {
      const id = row.dataset.botId!;
      const top = row.offsetTop;
      tops.set(id, top);
      const before = rowTops.current.get(id);
      if (still || before === undefined || before === top) continue;
      row.animate(
        [{ transform: `translateY(${before - top}px)` }, { transform: 'translateY(0)' }],
        { duration: 360, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      );
    }
    rowTops.current = tops;
  }, [ids]);
  useEffect(() => {
    const next = new Set(bots.map((bot) => bot.id));
    if (known.current) {
      const added = [...next].filter((id) => !known.current!.has(id));
      if (added.length) {
        setFresh(new Set(added));
        const timer = window.setTimeout(() => setFresh(new Set()), 1800);
        known.current = next;
        return () => window.clearTimeout(timer);
      }
    }
    known.current = next;
  }, [ids]);
  const link = (path: string) => (event: MouseEvent) => {
    if (!plain(event)) return;
    event.preventDefault();
    onNavigate(path);
  };
  const chatLink = (path: string) => (event: MouseEvent) => {
    link(path)(event);
    if (!event.defaultPrevented) return;
    let frames = 30;
    const focus = () => {
      const handled = !window.dispatchEvent(new Event('nod:focus-composer', { cancelable: true }));
      if (!handled && --frames > 0) requestAnimationFrame(focus);
    };
    requestAnimationFrame(focus);
  };
  const openMenu = (bot: Bot, point: { x: number; y: number }) => setMenu({ bot, point });
  return (
    <nav className="bot-nav" aria-label="Chats">
      <div className="bot-top">
        <Button variant="ghost" size="icon" aria-label="New nod" onClick={newBot}>
          <Plus size={16} aria-hidden="true" />
        </Button>
      </div>
      <Tooltip
        content={rail ? 'Nod' : undefined}
        detail={nodLine || 'Ask me anything'}
        side="right"
        delay={500}
      >
        <a
          href="/"
          className="bot-brand"
          aria-current={mainActive ? 'page' : undefined}
          aria-label={['Chat with Nod', nodWorking ? 'working' : null, nodUnread ? 'unread' : null]
            .filter(Boolean)
            .join(', ')}
          onClick={chatLink('/')}
        >
          <NodAvatar
            state={nodWorking ? 'working' : 'idle'}
            paused={!nodWorking}
            bleed={navBleed}
          />
          <span className="bot-meta">
            <span className="bot-name">Nod</span>
            <span className={`bot-sub${nodUnread ? ' bot-sub-unread' : ''}`}>
              {nodWorking ? (
                <LiveLine
                  item={activity?.find((item) => !item.botId && !item.background)}
                  history={false}
                />
              ) : (
                nodLine || 'Ask me anything'
              )}
            </span>
          </span>
          {nodUnread && <span className="bot-dot" aria-hidden="true" style={dotColor('')} />}
        </a>
      </Tooltip>
      {bots.length > 0 && (
        <>
          <hr className="bot-divider" aria-hidden="true" />
          <BotScroll>
            <ul className="bot-list" ref={list}>
              {bots.map((bot) => {
                const active = bot.id === activeId;
                const isUnread = !active && unread(bot);
                const live = botActivity(activity, bot.id);
                return (
                  <li
                    key={bot.id}
                    data-bot-id={bot.id}
                    className={fresh.has(bot.id) ? 'bot-fresh' : ''}
                  >
                    <Tooltip
                      content={rail ? bot.name : undefined}
                      detail={botLine(bot)}
                      side="right"
                      delay={500}
                    >
                      <a
                        href={botPath(bot.id)}
                        className="bot-item"
                        aria-current={active ? 'page' : undefined}
                        aria-label={[
                          bot.name,
                          bot.status === 'needs_you'
                            ? 'needs you'
                            : bot.status === 'working'
                              ? 'working'
                              : null,
                          isUnread ? 'unread' : null,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                        onClick={chatLink(botPath(bot.id))}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          openMenu(bot, { x: event.clientX, y: event.clientY });
                        }}
                        onKeyDown={(event: KeyboardEvent) => {
                          if (
                            event.key !== 'ContextMenu' &&
                            !(event.shiftKey && event.key === 'F10')
                          )
                            return;
                          event.preventDefault();
                          const box = event.currentTarget.getBoundingClientRect();
                          openMenu(bot, { x: box.left + 24, y: box.bottom });
                        }}
                      >
                        <BotAvatar
                          name={bot.name}
                          avatar={bot.avatar}
                          status={bot.status}
                          paused={bot.status === 'idle'}
                          bleed={navBleed}
                        />
                        <span className="bot-meta">
                          <span className="bot-name">{bot.name}</span>
                          <span className={`bot-sub${isUnread ? ' bot-sub-unread' : ''}`}>
                            {bot.status === 'working' ? (
                              <LiveLine item={live} history={false} />
                            ) : (
                              botLine(bot)
                            )}
                          </span>
                        </span>
                        {isUnread && (
                          <span
                            className="bot-dot"
                            aria-label="Unread"
                            style={dotColor(bot.avatar)}
                          />
                        )}
                      </a>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </BotScroll>
        </>
      )}
      <div className="bot-foot">
        {sidebarItems
          .filter((item) => sidebarFootPaths.has(item.path))
          .map((item) => (
            <a
              key={item.path}
              href={item.path}
              className="bot-foot-item"
              aria-current={path === item.path ? 'page' : undefined}
              onClick={link(item.path)}
            >
              <item.icon size={16} aria-hidden="true" />
              <span>{item.label}</span>
            </a>
          ))}
        <button
          type="button"
          className="bot-foot-item"
          aria-current={settingsActive ? 'page' : undefined}
          onClick={onSettings}
        >
          <Settings size={16} aria-hidden="true" />
          <span>Settings</span>
        </button>
      </div>
      {menu && (
        <ContextMenu
          bot={menu.bot}
          point={menu.point}
          onClose={() => setMenu(undefined)}
          onEdit={() => setEditing(menu.bot)}
          onRemove={() => setRemoving(menu.bot)}
        />
      )}
      {editing && (
        <EditBotDialog key={editing.id} bot={editing} onClose={() => setEditing(undefined)} />
      )}
      {removing && (
        <RemoveBotDialog
          key={removing.id}
          bot={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={() => {
            if (removing.id === activeId) onNavigate('/');
          }}
        />
      )}
    </nav>
  );
}

export function ChatTop({
  bot,
  toolsRef,
}: {
  bot?: Bot;
  toolsRef?(element: HTMLDivElement | null): void;
}) {
  const panel = useContext(PanelContext);
  const summary = bot ? bot.job || 'No job yet' : 'Your main assistant';
  return (
    <header className="chat-top">
      <h1 className="chat-pill-wrap">
        <button
          type="button"
          className="chat-pill"
          aria-expanded={panel.shown}
          aria-controls="bot-panel"
          title={summary}
          onClick={panel.toggle}
        >
          {bot ? (
            <BotAvatar
              name={bot.name}
              avatar={bot.avatar}
              status={bot.status}
              size="sm"
              paused={bot.status === 'idle'}
            />
          ) : (
            <NodAvatar size="sm" paused={!panel.running && !panel.needs} />
          )}
          <span className="chat-pill-name">{bot?.name ?? 'Nod'}</span>
          {(panel.needs > 0 || panel.running > 0) && (
            <span className="chat-pill-work" data-needs={panel.needs > 0 || undefined}>
              {panel.needs > 0 ? (
                <>
                  <span className="chat-pill-dot" aria-hidden="true" />
                  {panel.needs === 1 ? 'Needs you' : `${panel.needs} need you`}
                </>
              ) : (
                <>
                  <LoaderCircle size={12} className="spin" aria-hidden="true" />
                  {panel.running} running
                </>
              )}
            </span>
          )}
        </button>
      </h1>
      <div className="chat-top-tools" ref={toolsRef} />
    </header>
  );
}

async function uploadAvatar(dataUrl: string) {
  const blob = await (await fetch(dataUrl)).blob();
  const body = new FormData();
  body.append(
    'file',
    new File([blob], `avatar.${blob.type.split('/')[1] ?? 'webp'}`, { type: blob.type }),
  );
  return (await api<{ url: string }>('/api/uploads', { method: 'POST', body })).url;
}

function resizedImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type))
      return reject(new Error('Choose a PNG, JPG or WebP image.'));
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d')!;
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      URL.revokeObjectURL(url);
      const webp = canvas.toDataURL('image/webp', 0.86);
      resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.86));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be read.'));
    };
    image.src = url;
  });
}

function AvatarMenu({
  onPick,
  onCustomize,
  onClose,
}: {
  onPick(next: string): Promise<unknown> | void;
  onCustomize?(): void;
  onClose(): void;
}) {
  const [tab, setTab] = useState<'emoji' | 'upload'>('emoji');
  const [busy, setBusy] = useState(false);
  const save = (next: string | Promise<string>, done?: string) => {
    setBusy(true);
    void Promise.resolve(next)
      .then(onPick)
      .then(() => {
        if (done) toast(done);
        onClose();
      })
      .catch((cause) => toast(errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  const available = useClayAvailable();
  return (
    <div className="avatar-menu" role="dialog" aria-label="Change avatar">
      {onCustomize && available && (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            onClose();
            onCustomize();
          }}
        >
          Customize 3D avatar…
        </Button>
      )}
      <div className="avatar-tabs" role="tablist">
        {(
          [
            ['emoji', 'Emoji'],
            ['upload', 'Upload'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === 'emoji' ? (
        <div className="avatar-catalog">
          <Suspense fallback={<Loading />}>
            <EmojiCatalog
              autoFocus={false}
              skinTones={false}
              onSelect={(emoji) => !busy && save(emoji)}
            />
          </Suspense>
        </div>
      ) : (
        <div className="avatar-upload">
          <label>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) save(resizedImage(file).then(uploadAvatar), 'Avatar updated');
              }}
            />
            <Button render={<span />} variant="secondary" size="sm">
              Choose image…
            </Button>
          </label>
          <span className="avatar-hint">PNG or JPG, square works best.</span>
        </div>
      )}
      <button type="button" className="sr-only" onClick={onClose}>
        Close
      </button>
    </div>
  );
}

function AvatarField({
  name,
  avatar,
  status,
  size = 'lg',
  bot,
  onPick,
}: {
  name: string;
  avatar: string;
  status?: Bot['status'];
  bot?: Bot;
  size?: 'lg' | 'hero';
  onPick(next: string): Promise<unknown> | void;
}) {
  const available = useClayAvailable();
  const [menuOpen, setMenuOpen] = useState(false);
  const [clayOpen, setClayOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeMenu = () => {
    setMenuOpen(false);
    trigger.current?.focus();
  };
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [menuOpen]);
  useEffect(() => {
    if (!available && clayOpen && !bot) {
      setClayOpen(false);
      setMenuOpen(true);
    }
  }, [available, clayOpen, bot]);
  const fallback = parseClayAvatar(avatar) ?? defaultNodClayAvatar;
  return (
    <span className="avatar-wrap" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="avatar-button"
        aria-expanded={menuOpen || clayOpen}
        aria-label="Change avatar"
        onClick={() => {
          if (available) {
            setError('');
            setClayOpen(true);
          } else {
            setMenuOpen((value) => !value);
          }
        }}
        onContextMenu={(event) => {
          if (!available) return;
          event.preventDefault();
          setMenuOpen(true);
        }}
      >
        <BotAvatar
          name={name}
          avatar={avatar}
          status={status}
          size={size}
          paused={!status || status === 'idle'}
        />
        <span className="avatar-edit-badge" aria-hidden="true">
          <Pencil size={11} />
        </span>
      </button>
      {menuOpen && (
        <AvatarMenu
          onPick={onPick}
          onCustomize={() => {
            setError('');
            setClayOpen(true);
          }}
          onClose={closeMenu}
        />
      )}
      {bot
        ? clayOpen && <EditBotDialog bot={bot} onClose={() => setClayOpen(false)} />
        : available && (
            <ClayAvatarDialog
              open={clayOpen}
              mode="edit"
              title={`Edit ${name}`}
              initialName={name}
              canEditName={false}
              avatar={avatar}
              fallbackAvatar={fallback}
              busy={busy}
              error={error}
              onClearError={() => setError('')}
              onOpenChange={setClayOpen}
              onSubmit={async ({ avatar: next }) => {
                setBusy(true);
                setError('');
                try {
                  await onPick(next);
                  toast('Avatar updated');
                  setClayOpen(false);
                } catch (cause) {
                  setError(errorMessage(cause));
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}
    </span>
  );
}

export function NewBotDialog({ bots, onCreated }: { bots: Bot[]; onCreated(bot: Bot): void }) {
  const available = useClayAvailable();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const taken = useRef(bots);
  const createdBot = useRef(false);
  taken.current = bots;
  useEffect(() => {
    const show = () => {
      if (clayAvailable()) {
        setAvatar(pickBotClayAvatar(taken.current.map((bot) => bot.avatar)));
      } else {
        const free = botEmojis.filter(
          (emoji) => !taken.current.some((bot) => bot.avatar === emoji),
        );
        const choices = free.length ? free : botEmojis;
        setAvatar(choices[Math.floor(Math.random() * choices.length)]!);
      }
      setName(pickBotName(taken.current.map((bot) => bot.name)));
      setError('');
      createdBot.current = false;
      setOpen(true);
    };
    window.addEventListener('nod:new-bot', show);
    return () => window.removeEventListener('nod:new-bot', show);
  }, []);
  async function create(nextName: string, nextAvatar: string) {
    if (busy || !nextName.trim()) return;
    setBusy(true);
    setError('');
    try {
      const created = await api<Bot>('/api/bots', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: nextName, avatar: nextAvatar }),
      });
      botsChanged();
      createdBot.current = true;
      setOpen(false);
      onCreated(created);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  if (available) {
    const fallback = parseClayAvatar(avatar) ?? defaultNodClayAvatar;
    return (
      <ClayAvatarDialog
        open={open}
        mode="create"
        initialName={name}
        avatar={avatar}
        fallbackAvatar={fallback}
        busy={busy}
        error={error}
        onClearError={() => setError('')}
        onOpenChange={setOpen}
        finalFocus={() => !createdBot.current}
        onSubmit={({ name: nextName, avatar: nextAvatar }) => create(nextName, nextAvatar)}
      />
    );
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
      <DialogContent
        className="new-bot-dialog"
        aria-describedby={undefined}
        finalFocus={() => !createdBot.current}
      >
        <DialogTitle>Style your Nod</DialogTitle>
        <form
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            void create(name, avatar);
          }}
        >
          <div className="new-bot-identity">
            <AvatarField name={name.trim() || 'A'} avatar={avatar} onPick={setAvatar} />
            <Input
              autoFocus
              aria-label="Name"
              placeholder="Name"
              value={name}
              onFocus={(event) => event.currentTarget.select()}
              maxLength={botNameLimit}
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
            />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create'}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NameField({ bot }: { bot: Bot }) {
  const [value, setValue] = useState(bot.name);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(bot.name);
  }, [bot.name]);
  function commit() {
    if (!editing.current) return setValue(bot.name);
    editing.current = false;
    const next = value.replace(/\s+/g, ' ').trim();
    if (!next || next === bot.name) return setValue(bot.name);
    void changeBot(bot.id, { name: next }).catch((cause) => {
      toast(errorMessage(cause));
      setValue(bot.name);
    });
  }
  return (
    <input
      className="panel-name"
      value={value}
      maxLength={botNameLimit}
      aria-label="Name"
      onFocus={() => (editing.current = true)}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        editing.current = false;
        setValue(bot.name);
        event.currentTarget.blur();
      }}
    />
  );
}

function InstructionsRow({ bot }: { bot: Bot }) {
  const [editing, setEditing] = useState(false);
  const text = bot.instructions.trim();
  const words = text ? text.split(/\s+/u).length : 0;
  const lines = text ? text.split(/\n+/u).length : 0;
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  const summary = !words
    ? 'None'
    : lines > 1
      ? `${count(lines, 'line')} · ${count(words, 'word')}`
      : count(words, 'word');
  return (
    <>
      <button
        type="button"
        className="panel-row-head"
        aria-label="Edit instructions"
        onClick={() => setEditing(true)}
      >
        <span>Instructions</span>
        <span className="panel-row-value">{summary}</span>
        <ChevronRight size={14} aria-hidden="true" className="panel-row-icon" />
      </button>
      {editing && <InstructionsDialog bot={bot} onClose={() => setEditing(false)} />}
    </>
  );
}

function InstructionsDialog({ bot, onClose }: { bot: Bot; onClose(): void }) {
  const [value, setValue] = useState(bot.instructions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changed = value.trim() !== bot.instructions.trim();
  async function save() {
    if (!changed) return onClose();
    setBusy(true);
    setError('');
    try {
      await changeBot(bot.id, { instructions: value.trim() });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent className="instructions-dialog">
        <DialogTitle>Instructions</DialogTitle>
        <DialogDescription>
          Tell {bot.name} what to always or never do. Instructions shape its answers but never
          approve an action.
        </DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <textarea
            className="input"
            value={value}
            rows={10}
            autoFocus
            aria-label="Instructions"
            placeholder="Keep answers short. Always reply in English."
            maxLength={botInstructionsLimit}
            disabled={busy}
            onChange={(event) => {
              setValue(event.target.value);
              setError('');
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
              event.preventDefault();
              void save();
            }}
          />
          {error && <Notice kind="error">{error}</Notice>}
          <div className="instructions-dialog-actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !changed}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const PanelContext = createContext<{
  shown: boolean;
  toggle(): void;
  needs: number;
  running: number;
}>({
  shown: false,
  toggle() {},
  needs: 0,
  running: 0,
});

function useFirstWork(
  chat: string,
  available: boolean,
  taskIds: string[] | null,
  scheduleIds: string[] | null,
  onFirst: () => void,
) {
  const seen = useRef(new Map<string, Set<string>>());
  const tasksKey = taskIds?.join() ?? null;
  const schedulesKey = scheduleIds?.join() ?? null;
  useEffect(() => {
    if (!available) return;
    const fresh = (kind: 'task' | 'schedule', ids: string[] | null) => {
      if (!ids) return false;
      const key = `${kind}:${chat}`;
      const known = seen.current.get(key);
      seen.current.set(key, new Set(ids));
      const preference = `nod.panel-first.${kind}.${chat}` as const;
      if (!known) {
        if (ids.length) writeUiPreference(preference, 'seen');
        return false;
      }
      if (readUiPreference(preference) || !ids.some((id) => !known.has(id))) return false;
      writeUiPreference(preference, 'opened');
      return true;
    };
    const task = fresh('task', taskIds);
    const schedule = fresh('schedule', scheduleIds);
    if (task || schedule) onFirst();
  }, [chat, available, tasksKey, schedulesKey]);
}

export function PanelProvider({
  path,
  bot,
  available,
  ready,
  threadId,
  tasks,
  activity,
  onAsk,
  children,
}: {
  path: string;
  bot?: Bot;
  available: boolean;
  ready: boolean;
  threadId?: string;
  tasks: Task[];
  activity: Activity[];
  onAsk(text: string): void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [leavingFrom, setLeavingFrom] = useState<string>();
  if (open && !available) setOpen(false);
  const shown = open && available;
  const close = () => {
    if (shown) setLeavingFrom(path);
    setOpen(false);
  };
  const toggle = () => {
    if (shown) return close();
    setLeavingFrom(undefined);
    setOpen(true);
  };
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const work = sortWork(tasks, bot?.id);
  const plans = schedules.data && sortSchedules(schedules.data, bot?.id);
  useFirstWork(
    bot?.id ?? `nod-${threadId ?? ''}`,
    available && Boolean(bot || threadId),
    ready ? [...work.open, ...work.done].map((task) => task.id) : null,
    plans ? [...plans.upcoming, ...plans.inactive].map((item) => item.id) : null,
    () => {
      setLeavingFrom(undefined);
      setOpen(true);
    },
  );
  const needs = work.open.filter(
    (task) => task.status === 'needs_you' || task.status === 'failed',
  ).length;
  const [view, setView] = useState<WorkView | null>(null);
  if (view && !available) setView(null);
  useEffect(() => {
    if (!available) return;
    const openSchedules = (event: globalThis.MouseEvent) => {
      const link =
        event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
      if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (!link.closest('.chat-page')) return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || url.pathname !== '/tasks') return;
      event.preventDefault();
      setView({ kind: 'schedules' });
    };
    const openTask = (event: Event) => {
      const id = (event as CustomEvent<{ taskId?: unknown }>).detail?.taskId;
      if (typeof id !== 'string') return;
      event.preventDefault();
      setView({ kind: 'task', id });
    };
    const openSchedule = (event: Event) => {
      const id = (event as CustomEvent<{ scheduleId?: unknown }>).detail?.scheduleId;
      event.preventDefault();
      setView(typeof id === 'string' ? { kind: 'schedule', id } : { kind: 'schedules' });
    };
    document.addEventListener('click', openSchedules, true);
    window.addEventListener('nod:open-schedule', openSchedule);
    window.addEventListener('nod:open-task', openTask);
    return () => {
      window.removeEventListener('nod:open-task', openTask);
      document.removeEventListener('click', openSchedules, true);
      window.removeEventListener('nod:open-schedule', openSchedule);
    };
  }, [available]);
  return (
    <PanelContext.Provider value={{ shown, toggle, needs, running: work.open.length - needs }}>
      {children}
      {(shown || leavingFrom === path) && (
        <BotPanel
          bot={bot}
          closing={!shown}
          tasks={tasks}
          dialogOpen={Boolean(view)}
          onOpen={setView}
          onAsk={onAsk}
          onClose={close}
          onClosed={() => setLeavingFrom(undefined)}
        />
      )}
      {view && (
        <Suspense fallback={null}>
          <WorkDialog
            view={view}
            name={bot?.name ?? 'Nod'}
            botId={bot?.id}
            tasks={tasks}
            activity={activity}
            onView={setView}
            onAsk={onAsk}
            onClose={() => setView(null)}
          />
        </Suspense>
      )}
    </PanelContext.Provider>
  );
}

export function BotPanel({
  bot,
  closing,
  tasks,
  dialogOpen,
  onOpen,
  onAsk,
  onClose,
  onClosed,
}: {
  bot?: Bot;
  closing: boolean;
  tasks: Task[];
  dialogOpen: boolean;
  onOpen(view: WorkView): void;
  onAsk(text: string): void;
  onClose(): void;
  onClosed(): void;
}) {
  const [tab, setTab] = useState<'work' | 'settings'>('work');
  useEffect(() => {
    if (dialogOpen) return;
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      onClose();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose, dialogOpen]);
  const close = (
    <Button variant="ghost" size="icon" aria-label="Close settings" onClick={onClose}>
      <X size={16} aria-hidden="true" />
    </Button>
  );
  return (
    <aside
      id="bot-panel"
      className={`bot-panel${closing ? ' bot-panel-closing' : ''}`}
      aria-label={bot ? `${bot.name} settings` : 'Nod settings'}
      inert={closing}
      onTransitionEnd={(event) => {
        if (closing && event.target === event.currentTarget && event.propertyName === 'opacity')
          onClosed();
      }}
    >
      <div className="panel-head">
        <div className="panel-head-top">{close}</div>
        <div className="panel-identity">
          {bot ? (
            <AvatarField
              key={bot.id}
              name={bot.name}
              avatar={bot.avatar}
              status={bot.status}
              bot={bot}
              size="hero"
              onPick={(avatar) => changeBot(bot.id, { avatar })}
            />
          ) : (
            <NodAvatar size="hero" pokeable paused />
          )}
          <div className="panel-identity-text">
            {bot ? (
              <NameField key={bot.id} bot={bot} />
            ) : (
              <>
                <h2>Nod</h2>
                <p>Your main assistant</p>
              </>
            )}
          </div>
        </div>
      </div>
      <Tabs
        id="panel-tabs"
        panelId="panel-body"
        label={bot ? `${bot.name} panel` : 'Nod panel'}
        className="panel-tabs"
        items={[
          { value: 'work', label: 'Tasks' },
          { value: 'settings', label: 'Settings' },
        ]}
        value={tab}
        onValueChange={setTab}
      />
      <div
        className="panel-body"
        id="panel-body"
        role="tabpanel"
        aria-labelledby={`panel-tabs-${tab}`}
      >
        {tab === 'work' ? (
          <PanelWork
            botId={bot?.id}
            name={bot?.name ?? 'Nod'}
            tasks={tasks}
            onOpen={onOpen}
            onAsk={onAsk}
          />
        ) : bot ? (
          <>
            <div className="panel-rows">
              <div className="panel-row">
                <div className="panel-row-head panel-row-still">
                  <span>Model</span>
                  <BotModel bot={bot} />
                </div>
              </div>
              <div className="panel-row">
                <InstructionsRow key={bot.id} bot={bot} />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="panel-rows">
              <div className="panel-row">
                <div className="panel-row-head panel-row-still">
                  <span>Model</span>
                  <span className="panel-row-value">
                    <NodModelName />
                  </span>
                </div>
              </div>
              <div className="panel-row">
                <div className="panel-row-head panel-row-still">
                  <span>Apps</span>
                  <span className="panel-row-value">All connected apps</span>
                </div>
              </div>
              <div className="panel-row">
                <div className="panel-row-head panel-row-still">
                  <span>Memory</span>
                  <span className="panel-row-value">Yours</span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
