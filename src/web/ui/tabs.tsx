import type { ReactNode } from 'react';
import { Tabs as TabsPrimitive } from '@base-ui/react/tabs';
import { clsx as cn } from 'clsx';
import type { Size } from './button';
import './tabs.css';

export const TabsPanel = TabsPrimitive.Panel;

export function Tabs<Value extends string>({
  value,
  onValueChange,
  children,
}: {
  value: Value;
  onValueChange(value: NoInfer<Value>): void;
  children: ReactNode;
}) {
  return (
    <TabsPrimitive.Root className="tabs-root" value={value} onValueChange={onValueChange}>
      {children}
    </TabsPrimitive.Root>
  );
}

export function TabsList({
  label,
  items,
  variant = 'pills',
  size,
  className,
}: {
  label: string;
  items: readonly { value: string; label: ReactNode; count?: number; disabled?: boolean }[];
  variant?: 'pills' | 'underline';
  size?: Size;
  className?: string;
}) {
  return (
    <TabsPrimitive.List
      activateOnFocus
      data-size={size}
      className={cn('tabs', `tabs-${variant}`, className)}
      aria-label={label}
    >
      {items.map((item) => (
        <TabsPrimitive.Tab
          key={item.value}
          value={item.value}
          disabled={item.disabled}
          className="tabs-tab"
        >
          {item.label}
          {item.count !== undefined && <span className="tabs-count">{item.count}</span>}
        </TabsPrimitive.Tab>
      ))}
    </TabsPrimitive.List>
  );
}
