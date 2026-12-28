import { useContext, useEffect, useRef, useState, type ComponentProps } from 'react';
import { Input as InputPrimitive } from '@base-ui/react/input';
import { clsx as cn } from 'clsx';
import { Button, type Size } from './button';
import { EyeIcon, EyeSlashIcon } from './core-icons';
import { FieldLabel } from './field';

export function PasswordInput({
  className,
  disabled,
  revealLabel,
  size,
  ...props
}: Omit<ComponentProps<'input'>, 'size'> & { revealLabel?: string; size?: Size }) {
  const [visible, setVisible] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  const fieldLabel = useContext(FieldLabel);
  const secret = revealLabel ?? fieldLabel ?? (props.name === 'password' ? 'password' : 'value');
  const label = `${visible ? 'Hide' : 'Show'} ${secret}`;
  useEffect(() => {
    const hide = () => setVisible(false);
    const form = wrapper.current?.closest('form');
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    form?.addEventListener('reset', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      form?.removeEventListener('reset', hide);
    };
  }, []);
  useEffect(() => setVisible(false), [disabled]);
  return (
    <span className="password-input" data-size={size} ref={wrapper}>
      <InputPrimitive
        {...props}
        className={cn('input', className)}
        type={visible ? 'text' : 'password'}
        disabled={disabled}
        data-secret-input
        data-analytics-private
      />
      <Button
        type="button"
        variant="ghost"
        square
        size="sm"
        className="password-input-toggle"
        disabled={disabled}
        title={label}
        aria-label={label}
        aria-pressed={visible}
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeSlashIcon size="sm" /> : <EyeIcon size="sm" />}
      </Button>
    </span>
  );
}
