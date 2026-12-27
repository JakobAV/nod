import { useId, type ReactElement, type ReactNode } from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import './tooltip.css';

interface TooltipContent {
  content?: string;
  detail?: string;
  shortcut?: string;
  side?: TooltipPrimitive.Positioner.Props['side'];
}

export interface TooltipProps extends TooltipContent {
  delay?: number;
  disabled?: boolean;
  children: ReactElement;
}

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delay={500} timeout={0}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({ delay, disabled = false, children, ...popup }: TooltipProps) {
  const id = useId();
  const off = disabled || !popup.content;
  return (
    <TooltipPrimitive.Root disabled={off}>
      <TooltipPrimitive.Trigger
        delay={delay}
        aria-describedby={off ? undefined : id}
        render={children}
      />
      {popup.content && <TooltipPopup id={id} {...popup} />}
    </TooltipPrimitive.Root>
  );
}

export function TooltipGroup({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Root<{ id: string; content: string }>>
      {({ payload }) => (
        <>
          {children}
          {payload && <TooltipPopup {...payload} />}
        </>
      )}
    </TooltipPrimitive.Root>
  );
}

export function TooltipTrigger({ content, children }: { content: string; children: ReactElement }) {
  const id = useId();
  return (
    <TooltipPrimitive.Trigger payload={{ id, content }} aria-describedby={id} render={children} />
  );
}

function TooltipPopup({ id, content, detail, shortcut, side }: TooltipContent & { id: string }) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Positioner side={side} sideOffset={8} collisionPadding={8}>
        <TooltipPrimitive.Popup
          id={id}
          role="tooltip"
          className={detail === undefined ? 'tooltip-surface tooltip' : 'tooltip tooltip-card'}
          data-analytics-private
        >
          <span className="tooltip-label">{content}</span>
          {detail && <span className="tooltip-detail">{detail}</span>}
          {shortcut && <kbd>{shortcut}</kbd>}
        </TooltipPrimitive.Popup>
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}
