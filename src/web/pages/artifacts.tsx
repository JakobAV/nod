import { useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  artifactSorts,
  artifactTypes,
  type ArtifactSort,
  type ArtifactType,
} from '../../shared/attachment-kind';
import type { Artifact, ArtifactEntry, ArtifactVersion } from '../../shared/contracts';
import type { Bot } from '../lib/bots';
import { ActionMenu, ActionMenuItem } from '../components/action-menu';
import { useArtifactDrawer } from '../components/artifact-context';
import { ArtifactWorkspace } from '../components/artifact-workspace';
import { AttachTargets } from '../components/file-actions';
import { DataThumbnail, thumbnailKinds } from '../components/attachment-card';
import { FileGlyph } from '../components/attachment-glyph';
import type { ImagePreview } from '../components/attachment-images';
import {
  FileImage,
  FileSpreadsheet,
  FileText,
  Filter,
  Folder,
  LayoutGrid,
  List,
  Presentation,
  Trash2,
  type IconComponent,
} from '../components/icons';
import {
  AlertDialog,
  Button,
  DialogContent,
  DialogTitle,
  Loading,
  Notice,
  SearchField,
  Toggle,
  ToggleGroup,
} from '../components/ui';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { attachmentKind } from '../lib/attachment-kind';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { navigate } from '../lib/navigation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import '../components/attachment-card.css';
import './artifacts.css';

type ThumbnailKind = ComponentProps<typeof DataThumbnail>['kind'];

const typeLabels: Record<ArtifactType, string> = {
  docs: 'Docs',
  slides: 'Slides',
  data: 'Data',
  images: 'Images',
  files: 'Files',
};
const sortLabels: Record<ArtifactSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  title: 'Title, A to Z',
};
const typeIcons: Record<ArtifactType, IconComponent> = {
  docs: FileText,
  slides: Presentation,
  data: FileSpreadsheet,
  images: FileImage,
  files: Folder,
};

interface ArtifactList {
  artifacts: ArtifactEntry[];
  next?: string;
}

function ArtifactCards({
  artifacts,
  list,
  onVersions,
  onDelete,
}: {
  artifacts: ArtifactEntry[];
  list: boolean;
  onVersions(entry: ArtifactEntry, versions: ArtifactVersion[]): void;
  onDelete(entry: ArtifactEntry): void;
}) {
  const drawer = useArtifactDrawer();
  const format = useDateFormat();
  const [failed, setFailed] = useState<string | null>(null);
  const opening = useRef(0);
  const open = async (entry: ArtifactEntry) => {
    const request = ++opening.current;
    setFailed(null);
    try {
      const { versions } = await api<{ versions: ArtifactVersion[] }>(
        `/api/artifacts/${entry.id}/versions`,
      );
      if (request !== opening.current) return;
      if (!versions.length) throw new Error('The artifact has no versions.');
      onVersions(entry, versions);
      drawer.open(versions[0].artifact.id);
    } catch {
      if (request === opening.current) setFailed(entry.id);
    }
  };
  return (
    <ul className={list ? 'artifacts-grid is-list' : 'artifacts-grid'}>
      {artifacts.map((entry) => {
        const kind = attachmentKind(entry.artifact.mimeType, entry.artifact.name);
        return (
          <li key={entry.id}>
            <div className="artifacts-card">
              <button
                type="button"
                className="artifacts-card-open"
                onClick={() => void open(entry)}
              >
                {list ? (
                  <span className="artifacts-card-glyph" data-type={entry.type} aria-hidden="true">
                    <FileGlyph
                      name={entry.artifact.name}
                      mimeType={entry.artifact.mimeType}
                      size={20}
                    />
                  </span>
                ) : kind === 'image' ? (
                  <span className="artifacts-card-image" aria-hidden="true">
                    <img src={entry.artifact.url} alt="" loading="lazy" decoding="async" />
                  </span>
                ) : kind && thumbnailKinds.has(kind) ? (
                  <DataThumbnail item={entry.artifact} kind={kind as ThumbnailKind} wide />
                ) : (
                  <span className="artifacts-card-blank" aria-hidden="true">
                    <FileGlyph
                      name={entry.artifact.name}
                      mimeType={entry.artifact.mimeType}
                      size={32}
                    />
                  </span>
                )}
                <span className="artifacts-card-details">
                  <span className="artifacts-card-title">{entry.title}</span>
                  <span className="artifacts-card-meta">
                    {typeLabels[entry.type]} · Version {entry.version} ·{' '}
                    <time dateTime={entry.createdAt}>
                      {formatDateTime(entry.createdAt, format)}
                    </time>
                  </span>
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon"
                className="artifacts-card-delete"
                aria-label={`Delete ${entry.title}`}
                title="Delete"
                onClick={() => onDelete(entry)}
              >
                <Trash2 size={15} />
              </Button>
            </div>
            {failed === entry.id && <Notice>This artifact could not be opened. Try again.</Notice>}
          </li>
        );
      })}
    </ul>
  );
}

export function Artifacts({
  bots = [],
  onAttach,
}: {
  bots?: Bot[];
  onAttach?(artifact: Artifact, botId?: string): void;
}) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const [type, setType] = useState<ArtifactType | null>(null);
  const [sort, setSort] = useState<ArtifactSort>(
    () => artifactSorts.find((item) => item === readUiPreference('nod.artifacts-sort')) ?? 'newest',
  );
  const [list, setList] = useState(() => readUiPreference('nod.artifacts-view') === 'list');
  const filter = [
    search && `q=${encodeURIComponent(search)}`,
    type && `type=${type}`,
    sort !== 'newest' && `sort=${sort}`,
  ]
    .filter(Boolean)
    .join('&');
  const { data, error, refresh } = usePageData<ArtifactList>(
    `/api/artifacts${filter && `?${filter}`}`,
  );
  const [more, setMore] = useState<{
    filter: string;
    from?: string;
    artifacts: ArtifactEntry[];
    next?: string;
  } | null>(null);
  const current = useRef(filter);
  const removed = useRef(new Set<string>());
  current.current = filter;
  const loaded = more?.filter === filter && more.from === data?.next ? more : null;
  const older = loaded?.artifacts ?? [];
  const next = loaded ? loaded.next : data?.next;
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const olderFailed = failed === filter;
  const [opened, setOpened] = useState<{
    entry: ArtifactEntry;
    versions: ArtifactVersion[];
  } | null>(null);
  const [deleting, setDeleting] = useState<ArtifactEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    setDeleteError('');
    try {
      await api(`/api/artifacts/${deleting.id}`, { method: 'DELETE' });
      removed.current.add(deleting.id);
      if (opened?.entry.id === deleting.id) setOpened(null);
      setMore((value) =>
        value
          ? { ...value, artifacts: value.artifacts.filter((entry) => entry.id !== deleting.id) }
          : value,
      );
      setDeleting(null);
      await refresh();
    } catch (error) {
      setDeleteError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (onAttach) return;
    const attached = () => navigate('/');
    window.addEventListener('nod:attach-artifact', attached);
    return () => window.removeEventListener('nod:attach-artifact', attached);
  }, [onAttach]);
  const files: ImagePreview[] = (opened?.versions ?? []).map(({ version, artifact }, index) => ({
    id: artifact.id,
    url: artifact.url,
    name: `${opened!.entry.title} (version ${version})${/\.(?:n8n\.json|tar\.gz|[a-z0-9]{1,10})$/i.exec(artifact.name)?.[0] ?? ''}`,
    size: artifact.size,
    mimeType: artifact.mimeType,
    version: artifact.version,
    readOnly: index > 0,
  }));
  const shown = [
    ...(data?.artifacts ?? []),
    ...older.filter((entry) => !data?.artifacts.some((item) => item.id === entry.id)),
  ];
  const loadOlder = async () => {
    if (!next) return;
    setLoadingOlder(true);
    setFailed(null);
    try {
      const result = await api<ArtifactList>(
        `/api/artifacts?before=${encodeURIComponent(next)}${filter && `&${filter}`}`,
      );
      if (current.current !== filter) return;
      setMore({
        filter,
        from: loaded ? loaded.from : data?.next,
        artifacts: [...older, ...result.artifacts].filter(
          (entry) => !removed.current.has(entry.id),
        ),
        next: result.next,
      });
    } catch {
      setFailed(filter);
    } finally {
      setLoadingOlder(false);
    }
  };
  const handleArtifactSaved = (_previousId: string, artifact: Artifact) => {
    setOpened((currentOpened) => {
      if (!currentOpened || !artifact.version || currentOpened.entry.id !== artifact.version.id)
        return currentOpened;
      const nextVersion: ArtifactVersion = {
        version: artifact.version.version,
        createdAt: new Date().toISOString(),
        artifact,
      };
      return {
        entry: {
          ...currentOpened.entry,
          version: nextVersion.version,
          createdAt: nextVersion.createdAt,
          artifact,
        },
        versions: [
          nextVersion,
          ...currentOpened.versions.filter((item) => item.artifact.id !== artifact.id),
        ],
      };
    });
    void refresh();
  };
  const workspace = (
    <ArtifactWorkspace
      files={files}
      className="artifacts-workspace"
      onArtifactSaved={handleArtifactSaved}
    >
      <div className="artifacts-scroll">
        <div className="content-page secondary-page artifacts-page">
          <div className="artifacts-toolbar">
            <SearchField
              className="artifacts-search"
              type="search"
              value={query}
              placeholder="Search"
              aria-label="Search by title"
              onChange={(event) => setQuery(event.target.value)}
            />
            <ActionMenu
              label="Sort"
              trigger={
                <Button variant="ghost" size="icon" title={`Sort: ${sortLabels[sort]}`}>
                  <Filter size={16} />
                </Button>
              }
            >
              {(close) =>
                artifactSorts.map((item) => (
                  <ActionMenuItem
                    key={item}
                    checked={sort === item}
                    onClick={() => {
                      close();
                      setSort(item);
                      writeUiPreference('nod.artifacts-sort', item);
                    }}
                  >
                    {sortLabels[item]}
                  </ActionMenuItem>
                ))
              }
            </ActionMenu>
            <Button
              variant="ghost"
              size="icon"
              aria-label={list ? 'Show as grid' : 'Show as list'}
              title={list ? 'Show as grid' : 'Show as list'}
              onClick={() => {
                setList(!list);
                writeUiPreference('nod.artifacts-view', list ? 'grid' : 'list');
              }}
            >
              {list ? <LayoutGrid size={16} /> : <List size={16} />}
            </Button>
          </div>
          <ToggleGroup
            className="artifacts-types"
            aria-label="Show one type"
            value={type ? [type] : []}
            onValueChange={([value]) => setType(value ?? null)}
          >
            {artifactTypes.map((item) => {
              const Icon = typeIcons[item];
              return (
                <Toggle key={item} value={item} className="artifacts-type" data-type={item}>
                  <span className="artifacts-type-tile" aria-hidden="true">
                    <Icon size={20} strokeWidth={1.75} />
                  </span>
                  {typeLabels[item]}
                </Toggle>
              );
            })}
          </ToggleGroup>
          <div data-analytics-private>
            {error ? (
              <>
                <Notice>Your artifacts could not be loaded.</Notice>
                <Button variant="outline" onClick={() => void refresh()}>
                  Try again
                </Button>
              </>
            ) : !data ? (
              <div role="status">
                <Loading label="Loading artifacts" />
              </div>
            ) : !shown.length && (search || type) ? (
              <p className="artifacts-no-results">
                {search ? `Nothing matches “${search}”.` : `Nothing in ${typeLabels[type!]} yet.`}
              </p>
            ) : !shown.length ? (
              <section className="artifacts-empty" aria-labelledby="artifacts-empty-title">
                <span className="artifacts-empty-icon" aria-hidden="true">
                  <FileText size={32} />
                </span>
                <h2 id="artifacts-empty-title">No artifacts yet</h2>
                <p>
                  Every file Nod shares is kept here, with every version: pages, documents,
                  presentations, spreadsheets and images.
                </p>
              </section>
            ) : (
              <>
                <ArtifactCards
                  artifacts={shown}
                  list={list}
                  onVersions={(entry, versions) => setOpened({ entry, versions })}
                  onDelete={(entry) => {
                    setDeleteError('');
                    setDeleting(entry);
                  }}
                />
                {olderFailed && <Notice>Older artifacts could not be loaded.</Notice>}
                {next && (
                  <Button
                    variant="outline"
                    disabled={loadingOlder}
                    onClick={() => void loadOlder()}
                  >
                    Show older artifacts
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        <DialogContent>
          <DialogTitle>Delete {deleting?.title}?</DialogTitle>
          <p className="field-hint">
            Every version is deleted and the artifact is removed from the chat it was made in. This
            cannot be undone.
          </p>
          {deleteError && <Notice>{deleteError}</Notice>}
          <div className="dialog-actions">
            <Button variant="ghost" disabled={busy} onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
              Delete
            </Button>
          </div>
        </DialogContent>
      </AlertDialog>
    </ArtifactWorkspace>
  );
  return onAttach ? (
    <AttachTargets.Provider value={{ bots, onAttach }}>{workspace}</AttachTargets.Provider>
  ) : (
    workspace
  );
}
