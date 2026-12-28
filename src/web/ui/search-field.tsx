import type { ComponentProps } from 'react';
import { clsx as cn } from 'clsx';
import { Button } from './button';
import { MagnifyingGlassIcon, XIcon } from './common-icons';
import { Input } from './input';

export function SearchField({
  className,
  onClear,
  ...props
}: ComponentProps<typeof Input> & { onClear(): void }) {
  return (
    <div className={cn('search-field', className)}>
      <MagnifyingGlassIcon size="nav" />
      <Input {...props} />
      {props.value && !props.disabled ? (
        <Button
          type="button"
          variant="ghost"
          square
          size="sm"
          aria-label="Clear search"
          onClick={(event) => {
            event.currentTarget.parentElement?.querySelector('input')?.focus();
            onClear();
          }}
        >
          <XIcon size="sm" />
        </Button>
      ) : null}
    </div>
  );
}
