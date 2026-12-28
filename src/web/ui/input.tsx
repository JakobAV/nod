import type { ComponentProps } from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { clsx as cn } from 'clsx';
import type { Size } from './button';
import { PasswordInput } from './password-input';

export function Input({
  className,
  size,
  variant,
  ...props
}: Omit<ComponentProps<'input'>, 'size'> & { size?: Size; variant?: 'ghost' }) {
  return props.type === 'password' ? (
    <PasswordInput {...props} size={size} className={className} />
  ) : (
    <InputPrimitive
      {...props}
      data-size={size}
      data-variant={variant}
      className={cn('input', className)}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <InputPrimitive render={<textarea {...props} />} className={cn('input', className)} />;
}
