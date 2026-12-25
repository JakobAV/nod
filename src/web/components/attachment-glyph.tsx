import { FileTextIcon, TreeStructureIcon } from '../ui/common-icons';
import type { IconSize } from '../ui/core-icons';
import { attachmentKind } from '../lib/attachment-kind';

export function FileGlyph({
  name,
  mimeType,
  size,
  className,
}: {
  name: string;
  mimeType: string;
  size?: IconSize;
  className?: string;
}) {
  const Icon = attachmentKind(mimeType, name) === 'n8n-workflow' ? TreeStructureIcon : FileTextIcon;
  return <Icon className={className} size={size} aria-hidden="true" />;
}
