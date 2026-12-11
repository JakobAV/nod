import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { useUnmountOnClose } from './unmount-on-close';

let closeActive: (() => void) | undefined;
const forcedHints = new Set<string>();
const collisionAvoidance = { fallbackAxisSide: 'none' } as const;

export interface TooltipProps {
  content?: string;
  detail?: string;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delay?: number;
  forceOpen?: boolean;
  children: ReactElement;
}

export function Tooltip({
  content,
  detail,
  shortcut,
  side = 'top',
  delay = 100,
  forceOpen = false,
  children,
}: TooltipProps) {
  const id = useId();
  const dismissed = useRef(false);
  const [open, setOpen] = useState(false);
  const visible = Boolean(content) && (forceOpen || open);
  const actions = useUnmountOnClose(visible);
  const close = useCallback(() => setOpen(false), []);
  useLayoutEffect(() => {
    if (!forceOpen) return;
    forcedHints.add(id);
    closeActive?.();
    closeActive = undefined;
    return () => {
      forcedHints.delete(id);
    };
  }, [forceOpen, id]);
  useEffect(
    () => () => {
      if (closeActive === close) closeActive = undefined;
    },
    [close],
  );
  function dismiss() {
    dismissed.current = true;
    close();
  }
  const child = children as ReactElement<{ title?: string; 'aria-describedby'?: string }>;
  const description = [child.props['aria-describedby'], visible ? id : undefined]
    .filter(Boolean)
    .join(' ');
  return (
    <TooltipPrimitive.Root
      open={visible}
      disabled={!content}
      actionsRef={actions}
      onOpenChange={(next, details) => {
        if (!next) {
          if (details.reason === 'trigger-press' || details.reason === 'escape-key') dismiss();
          else close();
          return;
        }
        if (dismissed.current || (forcedHints.size && !forceOpen)) return;
        if (closeActive !== close) closeActive?.();
        closeActive = close;
        setOpen(true);
      }}
    >
      <TooltipPrimitive.Trigger
        delay={delay}
        render={cloneElement(child, {
          title: undefined,
          'aria-describedby': description || undefined,
        })}
        onPointerLeave={() => {
          dismissed.current = false;
        }}
        onBlur={() => {
          dismissed.current = false;
        }}
        onKeyDown={(event) => {
          if (['Enter', ' ', 'Tab'].includes(event.key)) dismiss();
        }}
      />
      {content && (
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Positioner
            className="tooltip-positioner"
            side={side}
            sideOffset={8}
            collisionPadding={8}
            collisionAvoidance={collisionAvoidance}
          >
            <TooltipPrimitive.Popup
              id={id}
              role="tooltip"
              className={detail === undefined ? 'tooltip-surface tooltip' : 'tooltip tooltip-card'}
              data-analytics-private
            >
              {detail === undefined ? (
                <span className="tooltip-label">{content}</span>
              ) : (
                <>
                  <strong className="tooltip-card-title">{content}</strong>
                  {detail && <span className="tooltip-card-detail">{detail}</span>}
                </>
              )}
              {shortcut && <kbd>{shortcut}</kbd>}
            </TooltipPrimitive.Popup>
          </TooltipPrimitive.Positioner>
        </TooltipPrimitive.Portal>
      )}
    </TooltipPrimitive.Root>
  );
}
