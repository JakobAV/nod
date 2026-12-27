import type { ReactNode } from 'react';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { clsx as cn } from 'clsx';
import { Button, type Size } from './button';
import './segmented-control.css';

export function SegmentedControl<Value extends string>({
  value,
  options,
  onValueChange,
  size,
  iconOnly = false,
  className,
  ...props
}: Omit<
  ToggleGroup.Props<Value>,
  'value' | 'defaultValue' | 'onValueChange' | 'multiple' | 'children' | 'className' | 'render'
> & {
  value: Value | null;
  options: readonly { value: Value; label: string; icon?: ReactNode }[];
  onValueChange(value: NoInfer<Value>): void;
  size?: Size;
  iconOnly?: boolean;
  className?: string;
}) {
  return (
    <ToggleGroup
      {...props}
      data-size={size}
      className={cn('segmented-control', className)}
      value={value === null ? [] : [value]}
      onValueChange={([next]) => {
        if (next) onValueChange(next);
      }}
    >
      {options.map((option) => (
        <Toggle
          key={option.value}
          value={option.value}
          aria-label={iconOnly ? option.label : undefined}
          render={
            <Button variant="ghost" square={iconOnly} title={iconOnly ? option.label : undefined} />
          }
        >
          {option.icon}
          {!iconOnly && option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
