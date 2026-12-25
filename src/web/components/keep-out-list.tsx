import { XIcon } from '../ui/icons';
import { Button } from '../ui/ui';
import { SettingRow } from '../ui/setting-row';

export function KeepOutList({
  title,
  hint,
  items,
  removeLabel,
  disabled,
  onRemove,
}: {
  title: string;
  hint: string;
  items: string[];
  removeLabel: (item: string) => string;
  disabled: boolean;
  onRemove: (item: string) => void;
}) {
  return (
    <>
      <SettingRow label={title} description={hint} />
      {items.map((item) => (
        <SettingRow
          key={item}
          className="keep-out-item"
          label={<span className="local-files-keep-out">{item}</span>}
        >
          <Button
            variant="ghost"
            size="sm"
            aria-label={removeLabel(item)}
            disabled={disabled}
            onClick={() => onRemove(item)}
          >
            <XIcon size="sm" aria-hidden="true" />
          </Button>
        </SettingRow>
      ))}
    </>
  );
}
