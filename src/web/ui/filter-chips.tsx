import { clsx as cn } from 'clsx';
import { Toggle } from '@base-ui/react/toggle';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import './filter-chips.css';

const all = 'all';

export function FilterChips<Value extends string>({
  label,
  value,
  options,
  onValueChange,
  className,
}: {
  label: string;
  value: Value | null;
  options: readonly { value: Value; label: string }[];
  onValueChange(value: NoInfer<Value> | null): void;
  className?: string;
}) {
  return (
    <ToggleGroup<Value | typeof all>
      className={cn('filter-chips', className)}
      aria-label={label}
      value={[value ?? all]}
      onValueChange={([next]) => {
        if (next) onValueChange(next === all ? null : (next as Value));
      }}
    >
      <Toggle value={all} className="filter-chip">
        All
      </Toggle>
      <span className="filter-chips-divider" aria-hidden="true" />
      {options.map((option) => (
        <Toggle key={option.value} value={option.value} className="filter-chip">
          {option.label}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
