import { Tooltip } from '../ui/tooltip';
import { lazy, Suspense, useEffect, useRef } from 'react';
import { Toggle } from '@base-ui/react/toggle';
import { Toolbar } from '@base-ui/react/toolbar';
import { PlusIcon } from '../ui/icons';
import { reactionEmoji } from '../../shared/emoji';
import { reactionName } from './message/reactions';
import { Loading } from '../ui/loading';
import './emoji-picker.css';

const EmojiCatalog = lazy(() => import('./emoji-catalog'));

const commonReactions = ['👍', '❤️', '😂', '🎉', '😮', '🙏'];

export default function ReactionPicker({
  expanded,
  keyboard,
  selected,
  onExpand,
  onSelect,
}: {
  expanded: boolean;
  keyboard: boolean;
  selected: string | null;
  onExpand(): void;
  onSelect(emoji: string, name: string): void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (expanded) return;
    const frame = requestAnimationFrame(() =>
      (
        strip.current?.querySelector<HTMLButtonElement>('[data-pressed]') ??
        strip.current?.querySelector<HTMLButtonElement>('button')
      )?.focus({ preventScroll: true, focusVisible: keyboard }),
    );
    return () => cancelAnimationFrame(frame);
  }, [expanded, keyboard]);
  if (expanded)
    return (
      <Suspense fallback={<Loading label="Loading emoji…" />}>
        <EmojiCatalog onSelect={onSelect} />
      </Suspense>
    );
  return (
    <Toolbar.Root className="chat-reaction-strip" aria-label="Quick reactions" ref={strip}>
      {commonReactions.map((emoji) => (
        <Tooltip key={emoji} content={reactionName(emoji)}>
          <Toolbar.Button
            render={<Toggle pressed={reactionEmoji(selected ?? '') === emoji} />}
            aria-label={reactionName(emoji)}
            onClick={() => onSelect(emoji, reactionName(emoji))}
          >
            <span aria-hidden="true">{emoji}</span>
          </Toolbar.Button>
        </Tooltip>
      ))}
      <Tooltip content="More emoji">
        <Toolbar.Button className="chat-reaction-more" aria-label="More emoji" onClick={onExpand}>
          <PlusIcon aria-hidden="true" />
        </Toolbar.Button>
      </Tooltip>
    </Toolbar.Root>
  );
}
