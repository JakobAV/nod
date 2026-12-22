import { useSyncExternalStore } from 'react';
import Picker, { Categories, EmojiStyle, Theme } from 'emoji-picker-react';
import { Flag, Gamepad2, Heart, Leaf, Lightbulb, Plane, Smile, Utensils } from '../ui/icons';
import { currentTheme, subscribeTheme } from '../lib/theme';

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
export default function EmojiCatalog({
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
}
