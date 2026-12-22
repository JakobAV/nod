import { useRef, useState, type ReactNode } from 'react';
import { Popover } from '@base-ui/react/popover';
import { focusFirstField, keepFocusInside, PopoverPositioner, PopoverRoot } from '../ui/ui';

export function StatementValue({
  text,
  label,
  children,
}: {
  text: ReactNode;
  label: string;
  children(close: () => void): ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const returnFocus = useRef(true);
  return (
    <PopoverRoot
      open={open}
      onOpenChange={(next, details) => {
        returnFocus.current = next || !['outside-press', 'focus-out'].includes(details.reason);
        setOpen(next);
      }}
    >
      <Popover.Trigger className="statement-value">{text}</Popover.Trigger>
      <Popover.Portal>
        <PopoverPositioner className="statement-pop-positioner" align="start" sideOffset={8}>
          <Popover.Popup
            ref={popup}
            className="statement-pop"
            aria-label={label}
            initialFocus={() => focusFirstField(popup.current)}
            finalFocus={() => returnFocus.current}
            onKeyDown={keepFocusInside}
          >
            {children(() => setOpen(false))}
          </Popover.Popup>
        </PopoverPositioner>
      </Popover.Portal>
    </PopoverRoot>
  );
}
