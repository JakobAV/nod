import { DownloadSimpleIcon } from '../ui/common-icons';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { FileGlyph } from './attachment-glyph';
import { ButtonLink } from '../ui/button';
import { Skeleton } from '../ui/loading';
import './attachment-status.css';
import './artifact-drawer.css';

export function PreviewUnavailable({
  item,
  message = 'Preview unavailable',
}: {
  item: ImagePreview;
  message?: string;
}) {
  return (
    <div className="artifact-empty" role="status">
      <FileGlyph name={item.name} mimeType={item.mimeType ?? ''} size="xl" />
      <span>{message}</span>
      {item.downloadUrl && ownedArtifactUrl(item.downloadUrl) && (
        <ButtonLink variant="secondary" href={item.downloadUrl} download={item.name}>
          <DownloadSimpleIcon aria-hidden="true" />
          Download
        </ButtonLink>
      )}
    </div>
  );
}

export function PreviewLoading() {
  return (
    <div className="artifact-loading" role="status" aria-label="Loading preview">
      {[72, 88, 64, 80, 46].map((width) => (
        <Skeleton key={width} style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}
