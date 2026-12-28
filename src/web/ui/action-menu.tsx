import type { ReactElement } from 'react';
import { Menu } from '@base-ui/react/menu';
import { clsx as cn } from 'clsx';
import { CheckIcon } from './common-icons';
import './action-menu.css';

type Positioning = Pick<Menu.Positioner.Props, 'align' | 'side' | 'sideOffset' | 'anchor'>;
type Styled<Props> = Omit<Props, 'className'> & { className?: string };

export function ActionMenuPopup({
  label,
  className,
  align = 'end',
  side,
  sideOffset = 8,
  anchor,
  ...props
}: Styled<Menu.Popup.Props> & Positioning & { label: string }) {
  return (
    <Menu.Portal>
      <Menu.Positioner
        align={align}
        side={side}
        sideOffset={sideOffset}
        anchor={anchor}
        collisionPadding={12}
      >
        <Menu.Popup
          aria-label={label}
          className={cn('menu action-menu-surface', className)}
          {...props}
        />
      </Menu.Positioner>
    </Menu.Portal>
  );
}

export function ActionMenuItem({
  className,
  destructive,
  ...props
}: Styled<Menu.Item.Props> & { destructive?: boolean }) {
  return (
    <Menu.Item
      {...props}
      data-destructive={destructive || undefined}
      className={cn('menu-item action-menu-item', className)}
    />
  );
}

export function ActionMenuRadioItem({
  className,
  children,
  ...props
}: Styled<Menu.RadioItem.Props>) {
  return (
    <Menu.RadioItem closeOnClick {...props} className={cn('menu-item action-menu-item', className)}>
      {children}
      <Menu.RadioItemIndicator className="action-menu-check">
        <CheckIcon size="nav" />
      </Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
}

export function ActionMenu({
  label,
  trigger,
  children,
  className,
  align,
  side,
  ...root
}: Omit<Menu.Root.Props, 'children'> &
  Pick<Positioning, 'align' | 'side'> &
  Pick<Menu.Popup.Props, 'children'> & {
    label: string;
    trigger: ReactElement;
    className?: string;
  }) {
  return (
    <Menu.Root modal={false} {...root}>
      <Menu.Trigger render={trigger} aria-label={label} />
      <ActionMenuPopup label={label} align={align} side={side} className={className}>
        {children}
      </ActionMenuPopup>
    </Menu.Root>
  );
}
