import { Select as SelectPrimitive } from '@base-ui/react/select';
import { clsx as cn } from 'clsx';
import { CheckIcon, CaretDownIcon } from './common-icons';
import type { Size } from './button';
import { Tooltip } from './tooltip';
import './select.css';

export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
}

export default function Select<Value extends string>({
  options,
  value,
  onValueChange,
  placeholder,
  className,
  size,
  plain = false,
  title,
  'aria-label': ariaLabel,
  ...props
}: Omit<
  SelectPrimitive.Root.Props<Value>,
  'items' | 'value' | 'onValueChange' | 'multiple' | 'children'
> & {
  options: readonly SelectOption<Value>[];
  value: Value | '';
  onValueChange(value: NoInfer<Value>): void;
  placeholder?: string;
  className?: string;
  size?: Size;
  plain?: boolean;
  title?: string;
  'aria-label'?: string;
}) {
  return (
    <SelectPrimitive.Root
      {...props}
      items={options}
      value={value || null}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      <Tooltip content={title}>
        <SelectPrimitive.Trigger
          data-size={size}
          className={cn('select-trigger', !plain && 'input', className)}
          aria-label={ariaLabel}
        >
          <SelectPrimitive.Value placeholder={placeholder} />
          <CaretDownIcon size="xs" />
        </SelectPrimitive.Trigger>
      </Tooltip>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          alignItemWithTrigger={false}
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <SelectPrimitive.Popup className="menu action-menu-surface select-popup">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="menu-item action-menu-item"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="action-menu-check">
                  <CheckIcon />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
