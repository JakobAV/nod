import { useId, useState, type ReactNode } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { clsx as cn } from 'clsx';
import { CheckIcon, CaretDownIcon } from './common-icons';
import { Button } from './button';
import { SearchField } from './search-field';
import type { SelectOption } from './select';
import { Tooltip } from './tooltip';
import './select.css';
import './search-picker.css';

export interface PickerOption extends SelectOption {
  keywords?: string;
}

type SearchPickerProps = {
  options: PickerOption[];
  noun: string;
  disabled?: boolean;
  readOnly?: boolean;
  labelledBy?: string;
  className?: string;
  icon?: ReactNode;
} & (
  | { multiple?: false; value: string; onChange(value: string): void }
  | { multiple: true; value: string[]; triggerLabel: string; onChange(value: string[]): void }
);

export function SearchPicker(props: SearchPickerProps) {
  const { options, noun, disabled, readOnly, labelledBy, className, icon, multiple } = props;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { contains } = Combobox.useFilter();
  const search = `Search ${noun}`;
  const selected = options.find((option) => option.value === props.value);
  const label = multiple ? props.triggerLabel : (selected?.label ?? String(props.value));
  const count = multiple ? props.value.length : 0;
  return (
    <Combobox.Root<PickerOption, boolean | undefined>
      items={options}
      multiple={multiple}
      value={
        multiple
          ? options.filter((option) => props.value.includes(option.value))
          : (selected ?? null)
      }
      onValueChange={(next: PickerOption | PickerOption[] | null) => {
        if (props.multiple) props.onChange((next as PickerOption[]).map((option) => option.value));
        else if (next) props.onChange((next as PickerOption).value);
      }}
      isItemEqualToValue={(item, value) => item.value === value.value}
      filter={(option, text) =>
        text
          .trim()
          .split(/\s+/)
          .every((word) => contains(`${option.label} ${option.keywords ?? ''}`, word))
      }
      inputValue={query}
      onInputValueChange={setQuery}
      open={open}
      onOpenChange={setOpen}
      autoHighlight
      disabled={disabled}
      readOnly={readOnly}
    >
      <Tooltip content={label}>
        <Combobox.Trigger
          className={cn(
            'search-picker-trigger',
            multiple ? 'button button-outline' : 'input select-trigger',
            className,
          )}
          aria-label={labelledBy ? undefined : count ? `${label} (${count})` : label}
          aria-labelledby={labelledBy && `${labelledBy} ${id}`}
          data-filtered={count > 0 || undefined}
        >
          {icon}
          <span id={id}>{label}</span>
          {count > 0 && <span className="search-picker-count">{count}</span>}
          <CaretDownIcon size="xs" />
        </Combobox.Trigger>
      </Tooltip>
      <Combobox.Portal>
        <Combobox.Positioner align="end" sideOffset={7} collisionPadding={12}>
          <Combobox.Popup className="search-picker-panel menu" aria-label={search}>
            <Combobox.Input
              render={<SearchField onClear={() => setQuery('')} />}
              aria-label={search}
              placeholder={search}
            />
            <Combobox.List className="search-picker-options" aria-label={noun}>
              {(option: PickerOption) => (
                <Combobox.Item
                  key={option.value}
                  value={option}
                  className="menu-item search-picker-option"
                >
                  {multiple && (
                    <span className="search-picker-checkbox">
                      <Combobox.ItemIndicator render={<CheckIcon size="xs" />} />
                    </span>
                  )}
                  <span className="search-picker-option-label">{option.label}</span>
                  {!multiple && <Combobox.ItemIndicator render={<CheckIcon />} />}
                </Combobox.Item>
              )}
            </Combobox.List>
            <Combobox.Empty className="search-picker-empty">No {noun} found.</Combobox.Empty>
            {props.multiple && (
              <div className="search-picker-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!props.value.length}
                  onClick={() => props.onChange([])}
                >
                  Clear all
                </Button>
                <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                  Done
                </Button>
              </div>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
