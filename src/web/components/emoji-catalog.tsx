import { useSyncExternalStore } from 'react';
import Picker, { Categories, EmojiStyle, Theme } from 'emoji-picker-react';
import {
  FlagIcon,
  GameControllerIcon,
  HeartIcon,
  LeafIcon,
  LightbulbIcon,
  AirplaneTiltIcon,
  SmileyIcon,
  ForkKnifeIcon,
} from '../ui/icons';
import { currentTheme, subscribeTheme } from '../lib/theme';

const EmojiPicker = (Picker as typeof Picker & { default?: typeof Picker }).default ?? Picker;
const categoryIcons = {
  [Categories.SMILEYS_PEOPLE]: <SmileyIcon aria-hidden="true" />,
  [Categories.ANIMALS_NATURE]: <LeafIcon aria-hidden="true" />,
  [Categories.FOOD_DRINK]: <ForkKnifeIcon aria-hidden="true" />,
  [Categories.TRAVEL_PLACES]: <AirplaneTiltIcon aria-hidden="true" />,
  [Categories.ACTIVITIES]: <GameControllerIcon aria-hidden="true" />,
  [Categories.OBJECTS]: <LightbulbIcon aria-hidden="true" />,
  [Categories.SYMBOLS]: <HeartIcon aria-hidden="true" />,
  [Categories.FLAGS]: <FlagIcon aria-hidden="true" />,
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
