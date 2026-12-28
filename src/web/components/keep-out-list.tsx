import { XIcon } from '../ui/icons';
import { Button } from '../ui/button';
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
        <SettingRow key={item} label={item}>
          <Button
            variant="ghost"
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
