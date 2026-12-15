import * as React from 'react';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx as cn } from 'clsx';
import { PasswordInput } from './password-input';
import { Tooltip, type TooltipProps } from './tooltip';
import { X } from './core-icons';

const buttonVariants = cva('button', {
  variants: {
    variant: {
      default: 'button-primary',
      secondary: 'button-secondary',
      ghost: 'button-ghost',
      outline: 'button-outline',
      destructive: 'button-destructive',
    },
    size: { default: 'button-default', sm: 'button-sm', icon: 'button-icon' },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

export function Button(
  options: useRender.ComponentProps<'button'> &
    VariantProps<typeof buttonVariants> & {
      shortcut?: string;
      tooltipSide?: TooltipProps['side'];
      tooltipDelay?: number;
    },
) {
  const { className, variant, size, render, title, shortcut, tooltipSide, tooltipDelay, ...props } =
    options;
  const control = useRender({
    render: render ?? <button />,
    props: { ...props, className: cn(buttonVariants({ variant, size }), className) },
  });
  if (!('title' in options)) return control;
  return (
    <Tooltip content={title} shortcut={shortcut} side={tooltipSide} delay={tooltipDelay}>
      {props.disabled && title && !render ? (
        <span className="tooltip-disabled-trigger" tabIndex={0}>
          {control}
        </span>
      ) : (
        control
      )}
    </Tooltip>
  );
}

interface FieldContext {
  id: string;
  label: string;
  labelId: string;
  hintId?: string;
  setControlId(id: string): void;
}
export const FieldLabelContext = React.createContext<FieldContext | undefined>(undefined);

export function fieldAttributes(
  props: React.AriaAttributes & { id?: string },
  field?: FieldContext,
) {
  return {
    id: props.id ?? field?.id,
    'aria-labelledby':
      props['aria-label'] !== undefined || props['aria-labelledby'] !== undefined
        ? props['aria-labelledby']
        : field?.labelId,
    'aria-describedby':
      [props['aria-describedby'], field?.hintId].filter(Boolean).join(' ') || undefined,
  };
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => {
  const field = React.useContext(FieldLabelContext);
  const attributes = fieldAttributes(props, field);
  React.useLayoutEffect(() => {
    if (attributes.id) field?.setControlId(attributes.id);
  }, [attributes.id, field?.setControlId]);
  return props.type === 'password' ? (
    <PasswordInput
      ref={ref}
      className={className}
      {...props}
      {...attributes}
      revealLabel={field?.label}
    />
  ) : (
    <input ref={ref} className={cn('input', className)} {...props} {...attributes} />
  );
});
Input.displayName = 'Input';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  const id = React.useId();
  const [controlId, setControlId] = React.useState(id);
  const field = {
    id,
    label,
    labelId: `${id}-label`,
    hintId: hint ? `${id}-hint` : undefined,
    setControlId,
  };
  let labelledControl = controlId;
  const controls = React.Children.map(children, (child) => {
    if (
      !React.isValidElement<React.AriaAttributes & { id?: string }>(child) ||
      !['input', 'textarea'].includes(String(child.type))
    )
      return child;
    const attributes = fieldAttributes(child.props, field);
    labelledControl = attributes.id!;
    return React.cloneElement(child, attributes);
  });
  return (
    <FieldLabelContext.Provider value={field}>
      <div className="field">
        <label id={field.labelId} htmlFor={labelledControl} className="field-label">
          {label}
        </label>
        {controls}
        {hint && (
          <span id={field.hintId} className="field-hint">
            {hint}
          </span>
        )}
      </div>
    </FieldLabelContext.Provider>
  );
}

export function Notice({
  children,
  kind = 'error',
  onDismiss,
}: {
  children: React.ReactNode;
  kind?: 'error' | 'info' | 'success';
  onDismiss?(): void;
}) {
  return (
    <div
      className={cn('notice', `notice-${kind}`, onDismiss && 'notice-dismissible')}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      {children}
      {onDismiss && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="notice-dismiss"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
