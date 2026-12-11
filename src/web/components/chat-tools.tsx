import { plainText } from '../lib/markdown';
import { useEffect, useId, useRef, useState } from 'react';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { visit } from 'unist-util-visit';
import type { Message, Task } from '../../shared/contracts';
import { api, errorMessage, requestAccountVersion } from '../lib/api';
import { analyticsForCurrentSession } from '../lib/analytics';
import { desktopSettingsAvailable } from '../lib/desktop';
import {
  isEditingTarget,
  isPrimaryModifier,
  navigate,
  shortcutLabel,
  sidebarItems,
} from '../lib/navigation';
import { botPath, focusMessage, type Bot } from '../lib/bots';
import { newBot } from './bots';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { useArtifactDrawer } from './artifact-context';
import { ownedArtifactUrl, type ImagePreview } from './attachment-images';
import { reuseFile } from './file-actions';
import { Button, Dialog, DialogContent, DialogTitle, SearchField, Skeleton } from './ui';
import { ArrowUpRight, Search } from './icons';

function highlighted(text: string, query: string) {
  const terms = [...new Set(query.match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter((term) => term.toUpperCase() !== 'OR')
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  return text
    .split(new RegExp(`(${terms.join('|')})`, 'giu'))
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

export function ChatTools({
  files,
  tasks = [],
  bots = [],
  enabled = true,
  botId,
}: {
  files: ImagePreview[];
  tasks?: Task[];
  bots?: Bot[];
  enabled?: boolean;
  botId?: string;
}) {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const drawer = useArtifactDrawer();
  const desktop = desktopSettingsAvailable();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const dateFormat = useDateFormat();
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'find' | 'commands'>('find');
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{
    query: string;
    items: Array<Message & { snippet?: string }>;
    error: string;
    loading: boolean;
  }>({ query: '', items: [], error: '', loading: false });
  const [attempt, setAttempt] = useState(0);
  const id = useId();
  const trimmedQuery = query.trim();
  const currentSearch = search.query === trimmedQuery;
  const results = currentSearch ? search.items : [];
  const error = currentSearch ? search.error : '';
  const loading =
    opened && mode === 'find' && Boolean(trimmedQuery) && (!currentSearch || search.loading);
  const active = useRef(0);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pendingAction = useRef<(() => void) | null>(null);
  function open(mode: 'find' | 'commands') {
    previousFocus.current = document.activeElement as HTMLElement | null;
    pendingAction.current = null;
    setQuery('');
    setMode(mode);
    setOpened(true);
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !isPrimaryModifier(event) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.defaultPrevented ||
        isEditingTarget(event.target)
      )
        return;
      if (
        !enabledRef.current ||
        document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')
      )
        return;
      if (
        event.key.toLowerCase() === 'k' ||
        (desktopSettingsAvailable() && event.key.toLowerCase() === 'f')
      ) {
        event.preventDefault();
        open(event.key.toLowerCase() === 'f' ? 'find' : 'commands');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    const version = ++active.current;
    if (!opened || mode !== 'find') return;
    if (!trimmedQuery) {
      setSearch({ query: '', items: [], error: '', loading: false });
      return;
    }
    const controller = new AbortController();
    setSearch({ query: trimmedQuery, items: [], error: '', loading: true });
    const timer = setTimeout(() => {
      void api<Array<Message & { snippet?: string }>>(
        `/api/messages/search?q=${encodeURIComponent(trimmedQuery)}${botId ? `&botId=${botId}` : ''}`,
        { signal: controller.signal },
      )
        .then((items) => {
          if (!controller.signal.aborted && active.current === version)
            setSearch({ query: trimmedQuery, items, error: '', loading: false });
        })
        .catch((cause) => {
          if (!controller.signal.aborted && active.current === version)
            setSearch({
              query: trimmedQuery,
              items: [],
              error: errorMessage(cause),
              loading: false,
            });
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [opened, mode, trimmedQuery, attempt]);
  const selectedFile = files.find(
    (file) => file.id === drawer.selectedId && !file.presentation && ownedArtifactUrl(file.url),
  );
  const commands = [
    ...(selectedFile
      ? [
          {
            id: 'reuse',
            label: 'Use selected file in message',
            action: (capture: ReturnType<typeof analyticsForCurrentSession>) =>
              reuseFile(selectedFile, 'commands', capture),
          },
        ]
      : []),
    {
      id: 'new-bot',
      label: 'New nod',
      action: newBot,
    },
    ...bots
      .filter((bot) => bot.id !== botId)
      .map((bot) => ({
        id: `bot:${bot.id}`,
        label: `Open ${bot.name}`,
        action: () => navigate(botPath(bot.id)),
      })),
    ...sidebarItems.map((item) => ({
      id: item.path,
      label: `Open ${item.label}`,
      action: () => navigate(item.path),
    })),
    ...files.map((file) => ({
      id: file.id,
      label: `Preview ${file.name}`,
      action: () => drawer.open(file.id),
    })),
    ...tasks
      .filter((task) => task.messageId)
      .map((task) => ({
        id: task.id,
        label: `Go to ${task.title}`,
        action: () => focusMessage(task.messageId!, botId),
      })),
  ]
    .filter((item) => item.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .slice(0, 30);
  const entries =
    mode === 'find'
      ? results.map((message) => ({
          id: message.id,
          message,
          action: () =>
            window.dispatchEvent(
              new CustomEvent('nod:focus-message', {
                detail: { messageId: message.id, ...(botId ? { botId } : {}) },
              }),
            ),
        }))
      : commands;
  function choose(index: number) {
    const entry = entries[index];
    if (!entry) return;
    const account = requestAccountVersion();
    const capture = analyticsForCurrentSession();
    pendingAction.current = () => {
      if (account === requestAccountVersion()) entry.action(capture);
    };
    setOpened(false);
  }
  return (
    <>
      <span className="chat-tools">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search chat"
          title="Search chat"
          shortcut={desktop ? shortcutLabel('f', mac) : undefined}
          aria-keyshortcuts={desktop ? `${mac ? 'Meta' : 'Control'}+F` : undefined}
          onClick={() => open('find')}
        >
          <Search size={16} />
        </Button>
      </span>
      <Dialog
        open={opened}
        onOpenChange={setOpened}
        onOpenChangeComplete={(next) => {
          if (next) return;
          const action = pendingAction.current;
          pendingAction.current = null;
          if (action) action();
          else if (previousFocus.current?.isConnected)
            previousFocus.current.focus({ preventScroll: true });
        }}
      >
        <DialogContent
          className="chat-search-dialog"
          data-analytics-private
          initialFocus={input}
          finalFocus={false}
        >
          <DialogTitle>{mode === 'find' ? 'Search chat' : 'Commands'}</DialogTitle>
          <Autocomplete.Root
            inline
            open={opened}
            filter={null}
            value={query}
            onValueChange={setQuery}
          >
            <Autocomplete.Input
              ref={input}
              render={
                <SearchField
                  onClear={() => {
                    setQuery('');
                    input.current?.focus();
                  }}
                />
              }
              aria-label={mode === 'find' ? 'Search messages' : 'Search commands'}
              aria-describedby={`${id}-keys`}
              autoComplete="off"
              spellCheck={false}
              placeholder={mode === 'find' ? 'Search messages' : 'Go to a page, file, or task'}
              maxLength={200}
              onKeyDown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  event.nativeEvent.isComposing ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.currentTarget.hasAttribute('aria-activedescendant')
                )
                  return;
                event.preventDefault();
                event.preventBaseUIHandler();
                choose(0);
              }}
            />
            <div className="chat-tool-results" aria-busy={loading}>
              <Autocomplete.List aria-label={mode === 'find' ? 'Search results' : 'Commands'}>
                {entries.map((entry, index) => {
                  const message = 'message' in entry ? entry.message : undefined;
                  let snippet = '';
                  if (message) {
                    const text = plainText(message.audioCaption ?? message.text);
                    const match = text
                      .toLocaleLowerCase()
                      .indexOf(trimmedQuery.toLocaleLowerCase());
                    const start = Math.max(0, match - 60);
                    snippet =
                      match < 0 && message.snippet
                        ? plainText(message.snippet)
                        : text
                          ? `${start > 0 ? '…' : ''}${text.slice(start, start + 220)}${text.length > start + 220 ? '…' : ''}`
                          : message.attachments.map((item) => item.name).join(', ') ||
                            'Audio message';
                  }
                  return (
                    <Autocomplete.Item
                      key={entry.id}
                      value={entry.id}
                      index={index}
                      nativeButton
                      render={<button type="button" />}
                      onClick={() => choose(index)}
                    >
                      {message ? (
                        <>
                          <span className="chat-search-meta">
                            <strong>{message.role === 'user' ? 'You' : 'Nod'}</strong>
                            <time dateTime={message.createdAt}>
                              {formatDateTime(message.createdAt, dateFormat)}
                            </time>
                            <ArrowUpRight size={14} aria-hidden="true" />
                          </span>
                          <span className="chat-search-excerpt">
                            {highlighted(snippet, trimmedQuery)}
                          </span>
                        </>
                      ) : 'label' in entry ? (
                        entry.label
                      ) : null}
                    </Autocomplete.Item>
                  );
                })}
              </Autocomplete.List>
              {loading ? (
                <div className="chat-search-loading" role="status" aria-label="Searching messages">
                  {[0, 1, 2].map((item) => (
                    <div className="chat-search-skeleton" key={item} aria-hidden="true">
                      <Skeleton style={{ width: '28%' }} />
                      <Skeleton style={{ width: '92%' }} />
                      <Skeleton style={{ width: '68%' }} />
                    </div>
                  ))}
                </div>
              ) : error ? (
                <div className="chat-search-state">
                  <p role="alert">{error}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAttempt((value) => value + 1)}
                  >
                    Try again
                  </Button>
                </div>
              ) : !entries.length ? (
                <div className="chat-search-state" role={trimmedQuery ? 'status' : undefined}>
                  {mode === 'commands' ? (
                    <p>No commands found.</p>
                  ) : trimmedQuery ? (
                    <>
                      <strong>No matching messages</strong>
                      <p>Try another word or phrase.</p>
                    </>
                  ) : (
                    <p>Search by word, name, or phrase.</p>
                  )}
                </div>
              ) : null}
            </div>
          </Autocomplete.Root>
          <footer className="chat-search-help">
            <span className="chat-search-count" role="status">
              {loading
                ? 'Searching…'
                : error
                  ? ''
                  : entries.length
                    ? `${entries.length} ${mode === 'find' ? (entries.length === 1 ? 'message' : 'messages') : 'commands'}`
                    : ''}
            </span>
            <span className="chat-search-keys" aria-hidden="true">
              <span>↑ ↓ Navigate</span>
              <span>↵ Open</span>
            </span>
          </footer>
          <span id={`${id}-keys`} className="sr-only">
            Use up and down arrows to choose a result, Enter to open, and Escape to close.
          </span>
        </DialogContent>
      </Dialog>
    </>
  );
}
