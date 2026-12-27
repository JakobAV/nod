import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { clsx as cn } from 'clsx';
import { CheckIcon } from './common-icons';
import './checkbox.css';

export function Checkbox({
  className,
  ...props
}: Omit<CheckboxPrimitive.Root.Props, 'className'> & { className?: string }) {
  return (
    <CheckboxPrimitive.Root {...props} className={cn('checkbox', className)}>
      <CheckboxPrimitive.Indicator>
        <CheckIcon size="xs" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
