import { useRef, useState, type ReactNode } from 'react';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { clsx as cn } from 'clsx';
import { CheckIcon, CaretDownIcon, MagnifyingGlassIcon, XIcon } from './common-icons';
import { Button, type Size } from './button';
import { Tooltip } from './tooltip';
import './select.css';

export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
  keywords?: string;
}

type SelectProps<Value extends string> = Omit<
  SelectPrimitive.Root.Props<Value>,
  'items' | 'value' | 'defaultValue' | 'onValueChange' | 'multiple' | 'children'
> & {
  options: readonly SelectOption<Value>[];
  filter?: string;
  icon?: ReactNode;
  placeholder?: string;
  className?: string;
  size?: Size;
  plain?: boolean;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
} & (
    | { multiple?: false; value: Value | ''; onValueChange(value: NoInfer<Value>): void }
    | { multiple: true; value: Value[]; onValueChange(value: NoInfer<Value>[]): void }
  );

export default function Select<Value extends string>({
  options,
  filter,
  icon,
  multiple,
  value,
  onValueChange,
  placeholder,
  className,
  size,
  plain,
  title,
  'aria-label': ariaLabel,
  'aria-labelledby': labelledBy,
  onOpenChange,
  ...props
}: SelectProps<Value>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [align, setAlign] = useState<'start' | 'end'>('start');
  const { contains } = SelectPrimitive.useFilter();
  const search = `Search ${filter}`;
  const known = value || options.some((option) => option.value === '');
  const selectedLabel = options.find((option) => option.value === value)?.label;
  const count = multiple ? value.length : 0;
  const select = (
    <SelectPrimitive.Root<Value, boolean>
      {...props}
      items={options}
      onOpenChange={(open, details) => {
        if (open && trigger.current) {
          const { left, right } = trigger.current.getBoundingClientRect();
          setAlign(left + right > window.innerWidth ? 'end' : 'start');
        }
        onOpenChange?.(open, details);
      }}
      multiple={multiple}
      value={known ? (value as Value) : null}
      onValueChange={(next) => {
        if (next !== null) (onValueChange as (value: Value | Value[]) => void)(next);
      }}
    >
      <Tooltip content={title ?? selectedLabel}>
        <SelectPrimitive.Trigger
          ref={trigger}
          data-size={size}
          className={cn(
            'select-trigger',
            !plain && 'input',
            multiple && 'select-multiple',
            className,
          )}
          aria-label={ariaLabel && count > 0 ? `${ariaLabel} (${count})` : ariaLabel}
          aria-labelledby={labelledBy}
        >
          {icon}
          {multiple ? (
            <>
              <span>{placeholder}</span>
              {count > 0 && <span className="select-count">{count}</span>}
            </>
          ) : (
            <SelectPrimitive.Value placeholder={placeholder} />
          )}
          <CaretDownIcon size="xs" />
        </SelectPrimitive.Trigger>
      </Tooltip>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          align={align}
          sideOffset={6}
          collisionPadding={12}
        >
          <SelectPrimitive.Popup data-size={size} className="menu select-popup">
            {filter && (
              <>
                <div className="select-filter">
                  <MagnifyingGlassIcon size="sm" />
                  <SelectPrimitive.Input aria-label={search} placeholder={search} />
                  <SelectPrimitive.Clear render={<Button variant="ghost" square size="sm" />}>
                    <XIcon size="sm" />
                  </SelectPrimitive.Clear>
                </div>
                <SelectPrimitive.Empty className="select-empty">
                  No {filter} found.
                </SelectPrimitive.Empty>
              </>
            )}
            <SelectPrimitive.List className="select-list">
              {options.map(({ value, label, keywords }) => (
                <SelectPrimitive.Item
                  key={value}
                  value={value}
                  label={keywords ? `${label} ${keywords}` : label}
                  className="menu-item select-item"
                >
                  <SelectPrimitive.ItemText>{label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator className="select-check">
                    <CheckIcon size="sm" />
                  </SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
  return filter ? (
    <SelectPrimitive.FilterProvider
      autoHighlight
      filter={(text, query) => query.split(/\s+/).every((word) => contains(text, word))}
    >
      {select}
    </SelectPrimitive.FilterProvider>
  ) : (
    select
  );
}
