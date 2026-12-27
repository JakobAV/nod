import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { clsx as cn } from 'clsx';
import './switch.css';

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
