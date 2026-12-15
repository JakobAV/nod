import { useEffect, useCallback, useState, useMemo, useRef, type ReactNode } from 'react';
import { captureAnalytics } from '../lib/analytics';
import { errorMessage } from '../lib/api';
import { attachmentKind } from '../lib/attachment-kind';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { loadAttachmentStyles } from './attachment-files';
import { PreviewLoading, PreviewUnavailable } from './attachment-status';
import { ArtifactDrawerContext } from './artifact-context';
import { Button } from './ui';
import type { AttachmentTrigger, ImagePreview } from './attachment-images';

function restoreAttachmentFocus(trigger: AttachmentTrigger | null) {
  if (!trigger?.element.isConnected) return;
  const { element, keyboard } = trigger;
  const options = { preventScroll: true, focusVisible: keyboard };
  element.focus(options);
  if (!keyboard) {
    element.dataset.attachmentPointerFocus = '';
    const controller = new AbortController();
    const reset = () => {
      delete element.dataset.attachmentPointerFocus;
      controller.abort();
    };
    for (const event of ['blur', 'keydown', 'pointerdown'])
      element.addEventListener(event, reset, { once: true, signal: controller.signal });
  }
}

export function ArtifactWorkspace({
  files,
  className,
  children,
  aside,
}: {
  files: ImagePreview[];
  className: string;
  children: ReactNode;
  aside?: ReactNode;
}) {
  const [state, setState] = useState<{ id: string; source?: 'drafts' } | null>(null);
  const [drafts, setDrafts] = useState<ImagePreview[]>([]);
  const trigger = useRef<AttachmentTrigger | null>(null);
  const items = state?.source === 'drafts' ? drafts : files;
  const retained = useRef<ImagePreview | null>(null);
  const current = state ? items.find((item) => item.id === state.id) : undefined;
  const [Drawer, setDrawer] = useState<typeof import('./artifact-drawer').default>();
  const [failure, setFailure] = useState('');
  const opening = Boolean(current) && !Drawer;
  useEffect(() => {
    if (!opening) return;
    let active = true;
    void Promise.all([import('./artifact-drawer'), loadAttachmentStyles()]).then(
      ([module]) => {
        if (active) setDrawer(() => module.default);
      },
      (cause) => {
        if (active) setFailure(`Nod could not load the file preview. ${errorMessage(cause)}`);
      },
    );
    return () => {
      active = false;
    };
  }, [opening]);
  if (current && Drawer) retained.current = current;
  const displayed =
    current ?? (retained.current && items.find((item) => item.id === retained.current!.id));
  const open = useCallback((id: string, from?: AttachmentTrigger, source?: 'drafts') => {
    trigger.current = from ?? null;
    setState({ id, source });
  }, []);
  const close = useCallback(() => {
    setState(null);
    setFailure('');
    restoreAttachmentFocus(trigger.current);
  }, []);
  const value = useMemo(
    () => ({ selectedId: current?.id ?? null, open, setDrafts }),
    [current?.id, open],
  );
  return (
    <ArtifactDrawerContext.Provider value={value}>
      <div
        className={className}
        onClick={(event) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          const link = event.target.closest<HTMLAnchorElement>('a[download]');
          const url = link?.getAttribute('href');
          if (!url || !ownedArtifactUrl(url)) return;
          const file = [...files, ...drafts].find(
            (item) => item.url === url || item.downloadUrl === url,
          );
          if (!file) return;
          captureAnalytics('artifact_action', {
            kind: attachmentKind(file.mimeType ?? '', file.name) ?? 'file',
            location: link?.closest('.artifact-drawer') ? 'drawer' : 'message',
            action: 'download_requested',
          });
        }}
      >
        {children}
        {current && !Drawer && (
          <aside
            className="artifact-drawer is-overlay"
            aria-label={current.name}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                close();
              }
            }}
          >
            <div className="artifact-empty">
              {failure ? (
                <PreviewUnavailable item={current} message={failure} />
              ) : (
                <PreviewLoading />
              )}
              <Button variant="outline" autoFocus onClick={close}>
                Close preview
              </Button>
            </div>
          </aside>
        )}
        {Drawer && displayed && (
          <Drawer
            visible={Boolean(current)}
            items={items}
            current={displayed}
            onSelect={(id) => setState({ id, source: state?.source })}
            onClose={close}
          />
        )}
        {!current && aside}
      </div>
    </ArtifactDrawerContext.Provider>
  );
}
