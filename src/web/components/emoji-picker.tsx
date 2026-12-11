import { Tooltip } from './tooltip';
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore } from 'react';
import { Toggle } from '@base-ui/react/toggle';
import { Toolbar } from '@base-ui/react/toolbar';
import { Flag, Gamepad2, Heart, Leaf, Lightbulb, Plane, Plus, Smile, Utensils } from './icons';
import { reactionEmoji } from '../../shared/emoji';
import { reactionName } from '../lib/reactions';
import { Loading } from './ui';
import { currentTheme, subscribeTheme } from '../lib/theme';

const commonReactions = ['👍', '❤️', '😂', '🎉', '😮', '🙏'];

export const EmojiCatalog = lazy(async () => {
  const { default: Picker, Categories, EmojiStyle, Theme } = await import('emoji-picker-react');
  const EmojiPicker = (Picker as typeof Picker & { default?: typeof Picker }).default ?? Picker;
  const categoryIcons = {
    [Categories.SMILEYS_PEOPLE]: <Smile size={18} aria-hidden="true" />,
    [Categories.ANIMALS_NATURE]: <Leaf size={18} aria-hidden="true" />,
    [Categories.FOOD_DRINK]: <Utensils size={18} aria-hidden="true" />,
    [Categories.TRAVEL_PLACES]: <Plane size={18} aria-hidden="true" />,
    [Categories.ACTIVITIES]: <Gamepad2 size={18} aria-hidden="true" />,
    [Categories.OBJECTS]: <Lightbulb size={18} aria-hidden="true" />,
    [Categories.SYMBOLS]: <Heart size={18} aria-hidden="true" />,
    [Categories.FLAGS]: <Flag size={18} aria-hidden="true" />,
  };
  return {
    default: function Catalog({
      onSelect,
      autoFocus = true,
      skinTones = true,
    }: {
      onSelect(emoji: string, name: string): void;
      autoFocus?: boolean;
      skinTones?: boolean;
    }) {
      const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => 'light');
      return (
        <EmojiPicker
          emojiStyle={EmojiStyle.NATIVE}
          theme={theme === 'dark' ? Theme.DARK : Theme.LIGHT}
          width="100%"
          height="100%"
          categoryIcons={categoryIcons}
          autoFocusSearch={autoFocus}
          skinTonesDisabled={!skinTones}
          searchPlaceholder="Search emoji"
          previewConfig={{ showPreview: false }}
          categories={[
            { category: Categories.SMILEYS_PEOPLE, name: 'Smileys and people' },
            { category: Categories.ANIMALS_NATURE, name: 'Animals and nature' },
            { category: Categories.FOOD_DRINK, name: 'Food and drink' },
            { category: Categories.TRAVEL_PLACES, name: 'Travel and places' },
            { category: Categories.ACTIVITIES, name: 'Activities' },
            { category: Categories.OBJECTS, name: 'Objects' },
            { category: Categories.SYMBOLS, name: 'Symbols' },
            { category: Categories.FLAGS, name: 'Flags' },
          ]}
          onEmojiClick={(selection) => {
            if (!selection.isCustom)
              onSelect(selection.emoji, selection.names.at(-1) ?? selection.emoji);
          }}
        />
      );
    },
  };
});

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
          <Plus size={19} aria-hidden="true" />
        </Toolbar.Button>
      </Tooltip>
    </Toolbar.Root>
  );
}
