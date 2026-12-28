import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { BrandMark } from '../../components/brand';
import { ClayAvatar } from '../../components/clay-avatar';
import { prefersReducedMotion } from '../../ui/motion';
import { useClayAvailable } from '../../lib/clay-avatar';
import { defaultNodClayAvatar } from '../../../shared/clay-avatar';
import { Button } from '../../ui/button';
import { clsx as cn } from 'clsx';

export type RevealStep = { wait?: number; typing?: number };

export function useReveal(
  sequence: readonly RevealStep[],
  { enabled = true }: { enabled?: boolean } = {},
) {
  const total = sequence.length;
  const [state, setState] = useState(() => ({
    revealed: enabled && !prefersReducedMotion() ? 0 : total,
    typing: false,
  }));
  const pending = useRef<number[]>([]);
  const signature = sequence.map((step) => `${step.wait ?? 0}:${step.typing ?? 0}`).join();
  useEffect(() => {
    if (prefersReducedMotion() || !enabled) {
      setState({ revealed: total, typing: false });
      return;
    }
    setState({ revealed: 0, typing: false });
    const timers: number[] = (pending.current = []);
    let at = 0;
    sequence.forEach((step, index) => {
      at += step.wait ?? 0;
      if (step.typing) {
        timers.push(window.setTimeout(() => setState({ revealed: index, typing: true }), at));
        at += step.typing;
      }
      timers.push(window.setTimeout(() => setState({ revealed: index + 1, typing: false }), at));
    });
    return () => timers.forEach(clearTimeout);
  }, [enabled, signature]);
  const done = state.revealed >= total;
  const skip = () => {
    pending.current.forEach(clearTimeout);
    setState((current) => ({ ...current, revealed: total, typing: false }));
  };
  useEffect(() => {
    if (done) return;
    const press = (event: KeyboardEvent) => {
      const surface =
        event.target === document.body || event.target === document.querySelector('.ob-main');
      if (event.key === 'Enter' && surface && !event.repeat) skip();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [done]);
  return {
    revealed: state.revealed,
    typing: state.typing,
    done,
    skip,
  };
}

export function Bubble({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('ob-bubble', className)} {...props} />;
}

function Typing({ on = true }: { on?: boolean }) {
  return (
    <div
      className="ob-bubble ob-typing"
      data-on={on}
      role={on ? 'status' : undefined}
      aria-label={on ? 'Nod is typing' : undefined}
      aria-hidden={!on}
    >
      <span />
      <span />
      <span />
    </div>
  );
}

function NodFace({ thinking }: { thinking: boolean }) {
  const clay = useClayAvailable();
  if (!clay) return <BrandMark />;
  return (
    <ClayAvatar
      config={defaultNodClayAvatar}
      state={thinking ? 'thinking' : 'idle'}
      size={32}
      paused={!thinking}
    />
  );
}

function NodRow({
  thinking = false,
  children,
  className,
}: {
  thinking?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('ob-row', className)}>
      <span className="ob-avatar">
        <NodFace thinking={thinking} />
      </span>
      <div className="ob-stack">{children}</div>
    </div>
  );
}

export function Messages({
  items,
  revealed = items.length,
  typing = false,
  className,
}: {
  items: ReactNode[];
  revealed?: number;
  typing?: boolean;
  className?: string;
}) {
  return (
    <NodRow thinking={typing} className={cn('ob-intro', className)}>
      {items.map((item, index) => (
        <div key={index} className="ob-message">
          <div
            className="ob-message-content"
            data-show={index < revealed}
            aria-hidden={index >= revealed}
            inert={index >= revealed}
          >
            {item}
          </div>
          <Typing on={typing && index === revealed} />
        </div>
      ))}
      {typing && !items.length && <Typing />}
    </NodRow>
  );
}

export function Footer({
  show = true,
  onBack,
  backLabel = 'Back',
  onSkip,
  skipLabel = 'Skip for now',
  onNext,
  nextLabel = 'Continue',
  nextDisabled = false,
  busy = false,
}: {
  show?: boolean;
  onBack?(): void;
  backLabel?: string;
  onSkip?(): void;
  skipLabel?: string;
  onNext?(): void;
  nextLabel?: ReactNode;
  nextDisabled?: boolean;
  busy?: boolean;
}) {
  return (
    <div className="ob-footer">
      {onBack && (
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          {backLabel}
        </Button>
      )}
      <div className="ob-footer-end">
        {onSkip && (
          <Button variant="ghost" onClick={onSkip} disabled={!show || busy}>
            {skipLabel}
          </Button>
        )}
        {onNext && (
          <Button
            variant="brand"
            className="ob-next"
            onClick={onNext}
            disabled={!show || nextDisabled || busy}
          >
            {nextLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
