import * as React from 'react';
import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog';
import { Checkbox as CheckboxPrimitive } from '@base-ui/react/checkbox';
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { Toggle as TogglePrimitive } from '@base-ui/react/toggle';
import { ToggleGroup as ToggleGroupPrimitive } from '@base-ui/react/toggle-group';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { Check, ChevronDown, LoaderCircle, Search, X } from './icons';
import { cn } from '../lib/utils';
import { PasswordInput } from './password-input';
import { Tooltip, type TooltipProps } from './tooltip';
import { useUnmountOnClose } from './unmount-on-close';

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

export function Button({
  className,
  variant,
  size,
  render,
  title,
  shortcut,
  tooltipSide,
  tooltipDelay,
  ...props
}: useRender.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    shortcut?: string;
    tooltipSide?: TooltipProps['side'];
    tooltipDelay?: number;
  }) {
  const control = useRender({
    render: render ?? <button />,
    props: { ...props, className: cn(buttonVariants({ variant, size }), className) },
  });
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
const FieldLabelContext = React.createContext<FieldContext | undefined>(undefined);

function fieldAttributes(props: React.AriaAttributes & { id?: string }, field?: FieldContext) {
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

function useClosingRoot<Details>(
  open: boolean | undefined,
  onOpenChange: ((open: boolean, details: Details) => void) | undefined,
) {
  const actions = useUnmountOnClose(open);
  return {
    actionsRef: actions,
    onOpenChange(next: boolean, details: Details) {
      onOpenChange?.(next, details);
      if (!next) actions.current?.unmount();
    },
  };
}

export function Dialog({ onOpenChange, ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

export function AlertDialog({ onOpenChange, ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

export function PopoverRoot({ onOpenChange, ...props }: Popover.Root.Props) {
  return <Popover.Root {...props} {...useClosingRoot(props.open, onOpenChange)} />;
}

export const AlertDialogTrigger = AlertDialogPrimitive.Trigger;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogTitle = DialogPrimitive.Title;
export const DialogDescription = DialogPrimitive.Description;
export const DialogClose = DialogPrimitive.Close;

function focusableFields(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('*')].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, input[type="hidden"]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden',
  );
}

function focusField(element: HTMLElement | undefined) {
  element?.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement) element.select();
}

export function focusFirstField(container: HTMLElement | null) {
  if (!container) return true;
  if (container.contains(document.activeElement)) return false;
  const field = focusableFields(container).find((element) => element.tagName !== 'A');
  if (!field) return container;
  focusField(field);
  return false;
}

export function keepFocusInside(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
  const fields = focusableFields(event.currentTarget);
  const edge = (event.shiftKey ? fields[0] : fields.at(-1)) ?? event.currentTarget;
  if (document.activeElement !== edge) return;
  event.preventDefault();
  focusField(event.shiftKey ? fields.at(-1) : fields[0]);
}

export function DialogContent({
  className,
  children,
  initialFocus,
  ...props
}: Omit<DialogPrimitive.Popup.Props, 'className' | 'ref'> & { className?: string }) {
  const popup = React.useRef<HTMLDivElement>(null);
  const keepFocus = React.useCallback((element: HTMLDivElement | null) => {
    popup.current = element;
    if (!element) return;
    const lost = (event: FocusEvent) => {
      const target = event.target as Element;
      queueMicrotask(() => {
        if (
          document.activeElement === document.body &&
          element.isConnected &&
          (!target.isConnected || !target.getClientRects().length)
        )
          element.focus({ preventScroll: true });
      });
    };
    element.addEventListener('focusout', lost, true);
    return () => element.removeEventListener('focusout', lost, true);
  }, []);
  return (
    <DialogPrimitive.Portal className="dialog-portal">
      <DialogPrimitive.Backdrop className="dialog-overlay" forceRender />
      <DialogPrimitive.Popup
        ref={keepFocus}
        className={cn('dialog-content', className)}
        initialFocus={(type) => {
          const target =
            typeof initialFocus === 'function'
              ? initialFocus(type)
              : typeof initialFocus === 'object'
                ? initialFocus.current
                : (initialFocus ?? true);
          return target === true || target === null ? focusFirstField(popup.current) : target;
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close
          className="button button-ghost button-icon dialog-close"
          aria-label="Close"
        >
          <X size={16} />
        </DialogPrimitive.Close>
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

const popoverCollisionAvoidance = { fallbackAxisSide: 'none' } as const;

export function PopoverPositioner(props: Popover.Positioner.Props) {
  return (
    <Popover.Positioner
      collisionPadding={0}
      collisionAvoidance={popoverCollisionAvoidance}
      {...props}
    />
  );
}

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

export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
}

export function Select<Value extends string>({
  options,
  value,
  onValueChange,
  placeholder,
  className,
  title,
  id,
  'aria-label': ariaLabel,
  ...props
}: Omit<
  SelectPrimitive.Root.Props<Value>,
  'items' | 'value' | 'onValueChange' | 'multiple' | 'children' | 'open' | 'onOpenChange'
> & {
  options: readonly SelectOption<Value>[];
  value: Value | '';
  onValueChange(value: NoInfer<Value>): void;
  placeholder?: string;
  className?: string;
  title?: string;
  'aria-label'?: string;
}) {
  const field = React.useContext(FieldLabelContext);
  const attributes = fieldAttributes({ id, 'aria-label': ariaLabel }, field);
  React.useLayoutEffect(() => {
    if (attributes.id) field?.setControlId(attributes.id);
  }, [attributes.id, field?.setControlId]);
  const [open, setOpen] = React.useState(false);
  const actions = useUnmountOnClose(open);
  return (
    <SelectPrimitive.Root
      {...props}
      items={options}
      value={value === '' ? null : value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) actions.current?.unmount();
      }}
      actionsRef={actions}
    >
      <Tooltip content={title}>
        <SelectPrimitive.Trigger
          className={cn('select-trigger', className)}
          aria-label={ariaLabel}
          {...attributes}
        >
          <SelectPrimitive.Value placeholder={placeholder} />
          <ChevronDown size={12} aria-hidden="true" />
        </SelectPrimitive.Trigger>
      </Tooltip>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          className="action-menu-positioner"
          alignItemWithTrigger={false}
          align="start"
          sideOffset={6}
          collisionPadding={12}
          collisionAvoidance={popoverCollisionAvoidance}
        >
          <SelectPrimitive.Popup className="menu action-menu-surface select-popup">
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                className="menu-item action-menu-item select-option"
              >
                <SelectPrimitive.ItemText className="select-option-label">
                  {option.label}
                </SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="select-option-check">
                  <Check size={16} aria-hidden="true" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export function SearchField({
  className,
  inputRef,
  onClear,
  clearLabel = 'Clear search',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  inputRef?: React.Ref<HTMLInputElement>;
  onClear?: () => void;
  clearLabel?: string;
}) {
  return (
    <div className={cn('search-field', className)}>
      <Search size={16} aria-hidden="true" />
      <Input ref={inputRef} {...props} />
      {onClear && props.value ? (
        <Button type="button" variant="ghost" size="icon" aria-label={clearLabel} onClick={onClear}>
          <X size={16} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
export function Switch({
  className,
  ...props
}: Omit<SwitchPrimitive.Root.Props, 'className' | 'render' | 'nativeButton' | 'checked'> & {
  className?: string;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
}) {
  return (
    <SwitchPrimitive.Root
      {...props}
      nativeButton
      render={<button />}
      className={cn('switch', className)}
    >
      <SwitchPrimitive.Thumb />
    </SwitchPrimitive.Root>
  );
}
export function Checkbox({
  className,
  ...props
}: Omit<CheckboxPrimitive.Root.Props, 'className'> & { className?: string }) {
  return (
    <CheckboxPrimitive.Root {...props} className={cn('checkbox', className)}>
      <CheckboxPrimitive.Indicator>
        <Check size={12} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

const ToggleGroupValue = React.createContext<readonly string[]>([]);

export function ToggleGroup<Value extends string>(props: ToggleGroupPrimitive.Props<Value>) {
  return (
    <ToggleGroupValue.Provider value={props.value ?? []}>
      <ToggleGroupPrimitive {...props} />
    </ToggleGroupValue.Provider>
  );
}

export function Toggle<Value extends string>(props: TogglePrimitive.Props<Value>) {
  const pressed = React.useContext(ToggleGroupValue);
  return (
    <TogglePrimitive
      {...props}
      data-composite-item-active={props.value && pressed.includes(props.value) ? '' : undefined}
    />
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

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const element = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const page = element.current?.closest<HTMLElement>('.secondary-page');
    const shown = performance.now();
    return () => {
      if (!page || performance.now() - shown <= 300) return;
      page.dataset.reveal = 'true';
      setTimeout(() => delete page.dataset.reveal, 700);
    };
  }, []);
  return (
    <div className="loading" ref={element}>
      <span className="loading-ghost" aria-hidden="true">
        {[58, 44, 51].map((width) => (
          <span key={width} className="resource-row">
            <Skeleton className="ghost-icon" />
            <span className="skeleton-lines">
              <Skeleton style={{ width: `${width}%` }} />
              <Skeleton style={{ width: `${width - 20}%` }} />
            </span>
          </span>
        ))}
      </span>
      <span className="loading-label">
        <LoaderCircle size={16} className="spin" />
        <span>{label}</span>
      </span>
    </div>
  );
}

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return <span aria-hidden="true" className={cn('skeleton', className)} {...props} />;
}
