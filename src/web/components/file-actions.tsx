import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import { CopyIcon, DownloadSimpleIcon, ListBulletsIcon, PlusIcon } from '../ui/icons';
import type { Artifact } from '../../shared/contracts';
import type { Bot } from '../lib/bots';
import type { ImagePreview } from './attachment-images';
import { artifactFromPreview, reuseFile } from './attachment-files';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { copyImage, selectedText } from '../lib/clipboard';
import { desktopFileAction, desktopFilesAvailable, nativeFileMenu } from '../lib/desktop';
import { errorMessage } from '../lib/api';
import { Button, ButtonLink } from '../ui/button';
import { analyticsForCurrentSession } from '../lib/analytics';
import { attachmentKind, textPreviewBytes } from '../lib/attachment-kind';
import { ActionMenu, ActionMenuItem } from '../ui/action-menu';
import { exportFile, exportFormats, tabSeparated } from '../lib/convert';

export const AttachTargets = createContext<{
  bots: Bot[];
  onAttach(artifact: Artifact, botId?: string): void;
} | null>(null);

export function fileDrag(event: React.DragEvent, item: ImagePreview) {
  const artifact = artifactFromPreview(item);
  if (!ownedArtifactUrl(artifact.url)) return;
  event.dataTransfer.setData('application/x-nod-artifact', JSON.stringify(artifact));
  event.dataTransfer.setData('text/uri-list', new URL(artifact.url, location.origin).href);
  event.dataTransfer.effectAllowed = 'copy';
  if (desktopFilesAvailable()) {
    event.preventDefault();
    void desktopFileAction(artifact.id, 'drag').catch((cause) =>
      window.dispatchEvent(new CustomEvent('nod:file-notice', { detail: errorMessage(cause) })),
    );
  }
}

export function prepareFile(item: ImagePreview) {
  const artifact = artifactFromPreview(item);
  if (desktopFilesAvailable() && ownedArtifactUrl(artifact.url))
    void desktopFileAction(artifact.id, 'prepare').catch(() => {});
}

export function FileActions({
  item,
  location = 'message',
}: {
  item: ImagePreview;
  location?: 'message' | 'drawer';
}) {
  const attachTargets = useContext(AttachTargets);
  const artifact = artifactFromPreview(item);
  const kind = attachmentKind(item.mimeType ?? '', item.name) ?? 'file';
  const actions = useRef<HTMLSpanElement>(null);
  const noticePanel = useRef<HTMLDivElement>(null);
  const focusNotice = useRef(false);
  const focusOrigin = useRef<HTMLElement | null>(null);
  const returnFocus = useRef(true);
  const activeId = useRef(item.id);
  activeId.current = item.id;
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setNotice('');
    setBusy(false);
    focusNotice.current = false;
    focusOrigin.current = null;
  }, [item.id]);
  useEffect(() => {
    if (!busy || !focusNotice.current) return;
    const cancel = () => {
      focusNotice.current = false;
    };
    const moved = (event: FocusEvent) => {
      if (event.target !== focusOrigin.current) cancel();
    };
    document.addEventListener('focusin', moved, true);
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    return () => {
      document.removeEventListener('focusin', moved, true);
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
    };
  }, [busy]);
  const image = /^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(item.mimeType ?? '');
  useEffect(() => {
    const target =
      actions.current?.closest<HTMLElement>(
        '.attachment-card,.attachment-image-item,.artifact-drawer-panel',
      ) ?? actions.current;
    if (!target || !desktopFilesAvailable()) return;
    const open = (event: MouseEvent) => {
      if (
        selectedText(target) ||
        (event.target as Element).closest('a[href],input,textarea,select,[contenteditable]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void menu();
    };
    target.addEventListener('contextmenu', open);
    return () => target.removeEventListener('contextmenu', open);
  }, [item.id, item.url, item.downloadUrl, image]);
  useEffect(() => {
    if (!notice || notice === 'Saved to Downloads') return;
    const timer = setTimeout(() => setNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!notice) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) event.preventDefault();
    };
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('keydown', escape, true);
    };
  }, [notice]);
  const converted =
    location === 'drawer' && kind !== 'file' && (kind === 'html' || item.size <= textPreviewBytes)
      ? exportFormats[kind]
      : undefined;
  const original =
    kind === 'html'
      ? 'HTML file'
      : kind === 'markdown'
        ? 'Markdown file'
        : kind === 'spreadsheet'
          ? `${/\.ods$/i.test(item.name) || artifact.mimeType.includes('opendocument') ? 'OpenDocument' : 'Excel'} file`
          : `${tabSeparated(item.name, artifact.mimeType) ? 'TSV' : 'CSV'} file`;
  if (!ownedArtifactUrl(artifact.url)) return null;
  function attach(botId?: string, capture = analyticsForCurrentSession()) {
    if (attachTargets) {
      capture('artifact_action', {
        kind,
        location,
        action: 'reuse_requested',
      });
      attachTargets.onAttach(artifact, botId);
      return;
    }
    reuseFile(item, location, capture);
  }
  async function run(action: string, origin?: HTMLElement, capture = analyticsForCurrentSession()) {
    if (action === 'reuse') {
      attach(undefined, capture);
      return;
    }
    focusOrigin.current = origin ?? null;
    focusNotice.current = action === 'save' && origin === document.activeElement;
    const id = item.id;
    if (activeId.current === id) setBusy(true);
    try {
      if (action === 'export' && converted && kind !== 'file') {
        const note = await exportFile(
          artifact.url,
          item.name,
          artifact.mimeType,
          item.size,
          kind,
          converted.format,
        );
        if (note && activeId.current === id) setNotice(note);
        capture('artifact_action', {
          kind,
          location,
          action: converted.format === 'pdf' ? 'print' : 'download_requested',
        });
      } else if (action === 'copy') {
        await copyImage(artifact.url);
        capture('artifact_action', { kind, location, action: 'copy' });
        if (activeId.current === id) setNotice('Image copied');
      } else {
        await desktopFileAction(artifact.id, action as 'save' | 'open' | 'show' | 'prepare');
        if (action === 'save') capture('artifact_action', { kind, location, action: 'download' });
        else if (action === 'open' || action === 'show')
          capture('artifact_action', {
            kind,
            location,
            action: action === 'open' ? 'open' : 'reveal',
          });
        if (activeId.current === id) setNotice(action === 'save' ? 'Saved to Downloads' : '');
      }
    } catch (cause) {
      if (activeId.current === id) setNotice(errorMessage(cause));
    } finally {
      if (activeId.current === id) setBusy(false);
    }
  }
  async function menu() {
    const capture = analyticsForCurrentSession();
    try {
      const action = await nativeFileMenu(artifact.id, image);
      if (action) await run(action, undefined, capture);
    } catch (cause) {
      setNotice(errorMessage(cause));
    }
  }
  return (
    <Popover.Root
      open={Boolean(notice)}
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === 'outside-press' || details.reason === 'focus-out')
          returnFocus.current = false;
        setNotice('');
      }}
    >
      <span className="file-actions" ref={actions}>
        {attachTargets && attachTargets.bots.length > 0 ? (
          <ActionMenu
            label={`Use ${item.name} in message`}
            trigger={
              <Button variant="ghost" square title="Add to message">
                <PlusIcon />
              </Button>
            }
          >
            <ActionMenuItem onClick={() => attach()}>Nod</ActionMenuItem>
            {attachTargets.bots.map((bot) => (
              <ActionMenuItem key={bot.id} onClick={() => attach(bot.id)}>
                {bot.name}
              </ActionMenuItem>
            ))}
          </ActionMenu>
        ) : (
          <Button
            variant="ghost"
            square
            aria-label={`Use ${item.name} in message`}
            title="Add to message"
            onClick={() => attach()}
          >
            <PlusIcon />
          </Button>
        )}
        {image && (
          <Button
            variant="ghost"
            square
            disabled={busy}
            aria-label={`Copy image ${item.name}`}
            title="Copy image"
            onClick={() => void run('copy')}
          >
            <CopyIcon />
          </Button>
        )}
        {converted ? (
          <ActionMenu
            label={`Download ${item.name}`}
            trigger={
              <Button variant="ghost" square title="Download" disabled={busy}>
                <DownloadSimpleIcon />
              </Button>
            }
          >
            <ActionMenuItem
              onClick={() => {
                if (desktopFilesAvailable()) void run('save');
                else {
                  const link = document.createElement('a');
                  link.href = artifact.url;
                  link.download = item.name;
                  link.click();
                  analyticsForCurrentSession()('artifact_action', {
                    kind,
                    location,
                    action: 'download_requested',
                  });
                }
              }}
            >
              {original}
            </ActionMenuItem>
            <ActionMenuItem onClick={() => void run('export')}>{converted.label}</ActionMenuItem>
          </ActionMenu>
        ) : desktopFilesAvailable() ? (
          <Button
            variant="ghost"
            square
            disabled={busy}
            aria-label={`Save ${item.name}`}
            title="Save to Downloads"
            onClick={(event) =>
              void run('save', event.detail === 0 ? event.currentTarget : undefined)
            }
          >
            <DownloadSimpleIcon />
          </Button>
        ) : (
          <ButtonLink
            variant="ghost"
            square
            title="Download file"
            href={artifact.url}
            download={item.name}
            aria-label={`Download ${item.name}`}
          >
            <DownloadSimpleIcon />
          </ButtonLink>
        )}
        {desktopFilesAvailable() && (
          <Button
            variant="ghost"
            square
            disabled={busy}
            aria-label={`File actions for ${item.name}`}
            title="More file actions"
            onClick={() => void menu()}
          >
            <ListBulletsIcon />
          </Button>
        )}
      </span>
      <Popover.Portal>
        <Popover.Positioner
          anchor={actions}
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={12}
        >
          <Popover.Popup
            ref={noticePanel}
            role="status"
            className="file-action-notice"
            data-analytics-private
            initialFocus={() => {
              returnFocus.current = true;
              const origin = focusOrigin.current;
              const focus =
                focusNotice.current &&
                (document.activeElement === origin ||
                  (document.activeElement === document.body && origin && !origin.isConnected));
              focusNotice.current = false;
              focusOrigin.current = null;
              return focus
                ? (noticePanel.current?.querySelector<HTMLElement>('button') ?? noticePanel.current)
                : false;
            }}
            finalFocus={() => {
              if (!returnFocus.current) return false;
              const focused = document.activeElement;
              if (focused !== document.body && !focused?.closest('.file-action-notice'))
                return false;
              return (
                actions.current?.querySelector<HTMLElement>('button:not(:disabled),a') ?? false
              );
            }}
          >
            {notice}
            {notice === 'Saved to Downloads' && (
              <>
                <Button type="button" variant="ghost" onClick={() => void run('open')}>
                  Open
                </Button>
                <Button type="button" variant="ghost" onClick={() => void run('show')}>
                  Show in folder
                </Button>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
