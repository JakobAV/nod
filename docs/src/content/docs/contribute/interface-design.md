---
title: Interface design
description: The colors, type, spacing and icons Nod's interface uses, the rules that keep it simple, and how to check a UI change.
sidebar:
  order: 7
---

This page lists the design rules for Nod's web and desktop interface, and how to check a UI change before you open a pull request.

Nod follows the [n8n brand system](https://guidelines.n8n.design/): neutral gray surfaces, black and white actions, a little pink and clear text. Nod keeps its own symbol. It's a product mark, not a copy of the n8n logo.

## Keep it simple

Chat is the main work area. Tasks, schedules, apps, channels and the Vault support it. Keep navigation and results clear, and keep decoration out of active work.

| Do                                                      | Don't                                                   |
| ------------------------------------------------------- | ------------------------------------------------------- |
| Let the content speak for itself                        | Add eyebrow labels above titles                         |
| Use a title only when it adds something                 | Write titles that restate what the screen already shows |
| Keep text short, with little text per screen            | Explain a control that's already clear                  |
| Show a state with an icon or text, plus its color       | Let color alone carry a state or a safety decision      |
| Keep statuses, tabs and navigation items clear controls | Style controls as marketing capsules                    |

Use CSS classes for the web interface. Nod imports the Tailwind Preflight reset. The build does not generate utility classes. Keep the styles for each feature with its components.

## Where to put web code

Keep a feature's components, style sheets, hooks and helpers together. Start with the folder that owns the change under `src/web`.

- `pages/` holds routes. Follow `pages/onboarding/` or `pages/chat/` for a page with several parts. Chat keeps search, unread state and the loading screen beside its `index.tsx`.
- `components/` holds features that several pages or entry points use. For example, `components/composer/` owns the editor, drafts and voice recorder. `components/message/` owns message bubbles, actions and formatted text.
- `ui/` holds controls that work across features, such as buttons, dialogs and pickers. A file here can import local code only from `ui/`, `lib/` and `src/shared/`. The lint check enforces this boundary.
- `lib/` holds shared infrastructure such as API requests and navigation. Keep hooks shared across features in `hooks/`.

Don't add `useEffect` or `useLayoutEffect` to a page or component. Put a hook that needs an effect in `hooks/`, where a person reads each new effect before it merges. Don't add a timer or `requestAnimationFrame` to make something work one tick later. See [Keep counts from rising](/contribute/checks-and-tests/#keep-counts-from-rising).

## How style sheets load

Import a component's style sheet in the component. This lets a dialog or browser handoff load its styles when it opens. Keep page styles for page layout. Style a variant with a class or attribute on the component. When a message wraps an action card, the message owns the spacing around the card.

`main.tsx` loads the startup foundations. Keep the reset, shared shell and common utilities in `styles.css` and use the tokens in `theme.css`. Independent sheets can load in either order. Give each property on a selector one owner.

When a loading screen shares a layout, import just that layout in both places. For example, `pages/chat/chat-skeleton.tsx` imports the chat, composer and message layout sheets. It can render before the editor and message actions load. The early web input in `opening.ts` has its own small `opening.css`. Run `pnpm run build` after moving an entry point or editor helper to check the preload and startup size limits.

Tests and the build's sign-in page load components in Node, which can't read a style sheet. `scripts/css-imports.mjs` makes each style sheet import an empty module there. Start any Node process that imports a web component with `--import ./scripts/css-imports.mjs`.

## Color

The palette lives in [`src/web/theme.css`](https://github.com/n8n-io/nod/blob/main/src/web/theme.css). Page styles use its variables. Don't add page-specific colors.

| Role                 | Variable                   | Light                    | Dark                   |
| -------------------- | -------------------------- | ------------------------ | ---------------------- |
| Page                 | `--surface-base`           | #fdfdfd                  | `--black` (#191919)    |
| Sidebar              | `--surface-sunken`         | #f5f5f5                  | #131313                |
| Cards, panels        | `--surface-raised`         | `--gray-0` (#fff)        | #202020                |
| Menus, dialogs, bars | `--surface-overlay`        | `--gray-0` (#fff)        | #262626                |
| Behind a dialog      | `--scrim`                  | 30% black                | 50% #000               |
| Quiet background     | `--color-bg-subtle`        | `--gray-15` (#f1f1f1)    | `--gray-90` (#242424)  |
| Strong background    | `--color-bg-strong`        | `--gray-20` (#eaeaea)    | `--gray-85` (#353535)  |
| Inverse fill         | `--color-bg-inverse`       | `--color-text`           | `--color-text`         |
| Main text            | `--color-text`             | `--black`                | `--white`              |
| Secondary text       | `--color-text-secondary`   | `--gray-80` (#464646)    | `--gray-30` (#d6d6d6)  |
| Tertiary text        | `--color-text-tertiary`    | `--gray-70` (#676767)    | `--gray-40` (#bfbfbf)  |
| Placeholder text     | `--color-text-placeholder` | `--gray-60` (#868686)    | `--gray-50` (#a4a4a4)  |
| Text on inverse fill | `--color-text-inverse`     | `--surface-base`         | `--surface-base`       |
| Fill and border base | `--base`                   | `--black`                | `--white`              |
| Fill at rest         | `--fill`                   | 5% base                  | 5% base                |
| Fill on hover        | `--fill-hover`             | 6% base                  | 7.5% base              |
| Selected row, tab    | `--fill-selected`          | 10% base                 | 12.5% base             |
| Pressed button       | `--fill-pressed`           | 14% base                 | 20% base               |
| Selected segment     | `--segment-selected`       | `--surface-raised`       | `--fill-selected`      |
| Checkbox, radio edge | `--border-active`          | 50% base                 | 50% base               |
| Field, card on hover | `--border-strong`          | 20% base                 | 20% base               |
| Field, card, divider | `--border`                 | 12% base                 | 12% base               |
| Quiet card edge      | `--border-light`           | 8% base                  | 8% base                |
| Faintest line        | `--border-faint`           | 5% base                  | 5% base                |
| Primary action       | `--primary`                | `--color-text`           | `--color-text`         |
| Text on primary      | `--primary-foreground`     | `--color-text-inverse`   | `--color-text-inverse` |
| Brand fill           | `--brand`                  | `--brand-pink` (#ff91ac) | `--brand-pink`         |
| Text on brand        | `--brand-foreground`       | `--black`                | `--black`              |
| Accent background    | `--accent-soft`            | `--pink-10` (#ffe8ec)    | `--pink-80` (#5a0026)  |
| Accent text, focus   | `--accent`, `--ring`       | `--pink-70` (#87003c)    | `--brand-pink`         |
| Sent message         | `--chat-sent`              | `--pink-20` (#ffd0d9)    | `--pink-80`            |
| Text on sent message | `--chat-sent-foreground`   | `--black`                | `--white`              |

Surfaces step up from the sidebar to menus and dialogs. In dark, each step is lighter than the one below it. In light, cards, menus and dialogs are all white, and a border or shadow sets them apart. In dark dialogs and menus, `--color-bg-subtle` is a step lighter so quiet backgrounds still show. The main chat input keeps its own `--composer-background`.

Fills mix `--base` with transparency, so they show on every surface and stack when a badge sits in a selected row.

| Fill              | Use for                                                                |
| ----------------- | ---------------------------------------------------------------------- |
| `--fill`          | Filled buttons at rest, neutral badges and avatars                     |
| `--fill-hover`    | Anything under the pointer: rows, tabs, menu items and neutral buttons |
| `--fill-selected` | The selected row or tab                                                |
| `--fill-pressed`  | A neutral button while pressed                                         |

A segmented control has a `--fill` track, and its selected segment uses `--segment-selected`, which is the lightest part of the control in both themes. On hover, only a segment's text color changes.

When a button or card floats over other content, layer the fill on its solid surface so the content doesn't show through. Use `--color-bg-subtle` and `--color-bg-strong` for static areas, such as messages and code blocks.

Borders mix `--base` with transparency, so the same border reads correctly on the page, raised panels and dialogs. Pick a border by strength and don't write a gray step for a line.

In a bot's chat, `.app-shell` carries `data-tone` with its 3D avatar's color, and `src/web/tones.css` derives the accent, brand, sent-bubble, selection, focus and pink chart variables from it, while the page, background and primary button colors stay neutral. So a chat element follows the bot's color only if it uses these variables: never write `--brand-pink`, a `--pink-*` step or a pink hex in chat UI. Color text and icons with `--accent`, not `--brand`, which is a fill and is too light for text in several avatar colors.

A focused text field shows only a stronger 1 px border, `--border-active`, with no halo. A field with an error keeps its red border and halo, and the border doubles to 2 px on focus. Selects use it for keyboard focus and while open. The chat composer keeps its own softer focus style.

Use black text on brand pink. Brand pink text doesn't have enough contrast on a light surface, so light-theme accent text and keyboard focus use deep pink, `--pink-70`.

A text link takes the color of the text around it and has a soft underline that gets stronger on hover. `src/web/ui/text-link.css` gives this to every `<a>` without a class. Add `text-link` to a link that needs its own class, or to a button that reads as a link. Don't set a link's color or underline in a page's CSS.

| Element                                         | Minimum contrast |
| ----------------------------------------------- | ---------------- |
| Body text                                       | 7:1              |
| Small text, placeholders, links and status text | 4.5:1            |
| Checkbox and radio edges, and focus             | 3:1              |
| Field and card edges, and dividers              | Can be softer    |

Success (`--success`), warning (`--warning`), error (`--error`) and information (`--info`) are product states, each with a `-soft` background. Always pair them with an icon or text. Use `--destructive` only as a fill. An action in red text, such as **Delete** in a menu, uses `--destructive-text`, which is lighter in dark, and an error message uses `--error`.

Native charts use the [brand's pink and neutral palette](https://guidelines.n8n.design/colors) through `--chart-1` to `--chart-12`. Use `--chart-line-1` to `--chart-line-3` for lines and bar outlines so marks stay readable on light and dark surfaces. Keep category names, values and line styles available; color alone must not identify a series. Maps, diagrams and other native visuals use the same pink selection and neutral surface tokens as the rest of the interface. Reserve success, warning, error and information colors for actual states, not chart categories.

## Buttons

`Button` and `ButtonLink` take a `variant`:

| Variant                | Look                          | Use for                                                      |
| ---------------------- | ----------------------------- | ------------------------------------------------------------ |
| `brand`                | Pink, or the bot's color      | Send in the composer, the next step in onboarding, a new Nod |
| `primary`, the default | Black in light, white in dark | The main action in a dialog, form or page                    |
| `secondary`            | Gray                          | An action beside the main one, or in a row or card           |
| `ghost`                | No background until hover     | Toolbars, icon buttons and other quiet actions               |
| `destructive`          | Red                           | Deleting, removing and disconnecting                         |

- Use `brand` sparingly: at most one in a view, and none in Settings or ordinary dialogs.
- A `secondary` or `ghost` button keeps its hover look while the menu or popover it opens is showing.
- A button that draws its own fill uses `--primary`. `--brand` also marks selection, progress and focus.

## Control sizes

Buttons, fields, selects and tabs share three sizes, set in `src/web/theme.css`. Most controls need no size.

| Size              | Height | Side padding | Text | Use for                                                |
| ----------------- | ------ | ------------ | ---- | ------------------------------------------------------ |
| `sm`              | 24px   | 8px          | 12px | Controls inside a message, a list row or another field |
| `md`, the default | 32px   | 12px         | 14px | Everything else                                        |
| `lg`              | 36px   | 16px         | 14px | The main action on a page, and onboarding              |

- Set a size with the `size` prop, or with `data-size` on a group to size every control in it. A control's own `size` wins over its group's. Menus and dialogs open outside the group, so they keep the default. A select's menu is the exception: its rows match the height of the control, and are at least 44px high on phones and touch screens.
- Use `square` for an icon button. It works at every size. In an `sm` button, set the icon to `size="sm"` too.
- `Select` looks like a field and takes a `size`. Use `plain` for one that reads as text, such as the file picker in a drawer's header. A plain one follows the text around it, not the scale.
- A new control takes its height from `--size-control`, its side padding from `--size-control-padding` and its text size from `--font-size-control`. Don't set a control's height in a page's CSS.
- A button inside a field is `sm`.
- `Input` and `SearchField` take `variant="ghost"` for a field with no border or background, such as the search at the top of a menu or popover.
- A segmented control's whole track takes `--size-control`, so it lines up with a button or field beside it. Its segments fit inside.
- Don't add a size for one screen. If several screens need one, add it to the scale.

Checkboxes, radio buttons and switches have one size. The scale doesn't grow on touch screens.

## Type

On macOS, the interface uses the system font, San Francisco. On other systems it uses Inter Variable, which Nod serves from `public/fonts`. Code uses SF Mono in Safari, Menlo in other macOS browsers and the desktop app, and Geist Mono everywhere else. Inter and Geist Mono use the SIL Open Font License. Use regular weight for body text and medium for headings. Use `--font-sans` and `--font-mono` from `src/web/base.css` instead of naming a font.

For web startup, Nod uses a small copy of Geist Mono from `src/web/fonts`. It contains basic Latin characters and common symbols. When a character needs the full font, Nod switches the entire family to that font. This keeps letter spacing consistent within a word. The desktop app uses the full font directly. Browsers download Inter only on systems that don't have the macOS system font.

Let the operating system control font smoothing in the desktop app, the setup window and document previews. Check text at the default zoom level.

| Use                                              | Variable              | Size                   |
| ------------------------------------------------ | --------------------- | ---------------------- |
| Welcome and sign-in titles, large single numbers | `--font-size-display` | 32 px; 28 px on phones |
| Page and dialog titles                           | `--font-size-title`   | 22 px                  |
| Section, card and chat headings                  | `--font-size-heading` | 15 px                  |
| Messages and the composer                        | `--font-size-chat`    | 15 px                  |
| Controls, rows and paragraphs                    | `--font-size-body`    | 14 px                  |
| Details, badges, hints and chart labels          | `--font-size-caption` | 12 px                  |

Pick a size by role, not by its pixel value, and don't write a pixel size for interface text. The page itself uses `--font-size-body`, so set a size only where text differs from it.

Text fields use the same sizes on phones. iOS normally zooms in when a field smaller than 16 px gets focus, so `public/theme-init.js` adds `maximum-scale=1` to the page's viewport in Safari on iPhones and iPads, which still allows pinch zoom. Don't add it to the HTML or widen the check, because Android and browsers inside other iOS apps would then block pinch zoom. Those iOS browsers zoom in on focus instead.

Don't set `letter-spacing` on interface text. San Francisco and Inter both tighten themselves as text gets larger, so extra spacing is applied twice. The exceptions are the Nod wordmark, masked passwords, codes and reference numbers, and short uppercase labels or initials.

A few sizes stay as numbers:

- Emoji, avatar letters and the text drawn inside the n8n workflow canvas follow the size of their graphic.
- Code in a message is sized in `em`, so it follows the text around it.
- Document and slide previews keep the sizes of the document.

Turn on standard ligatures, balance short headings, and let paragraphs wrap naturally. Keep code, passwords, URLs and user content in their original case. Don't apply the brand's uppercase capsule style to technical data.

## Spacing and shape

| Rule           | Value                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------- |
| Layout spacing | 8 px steps; 4 px and 12 px for small controls and details                                           |
| Corners        | 8 px for controls, 12 px for content, 16 px for dialogs; fully round for dots, avatars and switches |
| Content width  | Pages up to 1184 px, chat up to 880 px                                                              |
| Phone inset    | 16 px                                                                                               |
| Depth          | Borders and space for lists; a [shadow](#shadows) for anything that sits above the page             |

Page padding changes with the available width. Pages share one title size, and actions align with the page heading.

Leave 8 px before a file preview that follows reply text or an action card in the same message.

### Shadows

Things that sit above the page get a shadow, and most also get a thin edge. Write both in one line: `box-shadow: var(--edge), var(--shadow-menu)`. Cards that only have a border keep the border.

| Variable                  | Edge with it   | Use for                                                                          |
| ------------------------- | -------------- | -------------------------------------------------------------------------------- |
| `--shadow-control`        | None           | The selected segment or tab, the switch knob, Send and small buttons over images |
| `--shadow-card`           | `--edge`       | Task chips, cards in chat, map pins, page and slide previews                     |
| `--shadow-composer`       | `--edge`       | The message field                                                                |
| `--shadow-composer-focus` | `--edge-focus` | The message field with focus                                                     |
| `--shadow-menu`           | `--edge`       | Menus, popovers, tooltips, toasts and floating bars                              |
| `--shadow-dialog`         | `--edge`       | Dialogs                                                                          |

The edge is 0.5 px wide, or 1 px on screens below 2x. It sits outside the box in light and inside it in dark, and takes no space. The shadow and edge variables change with the theme, so a component needs no dark rule of its own. Only `theme.css` uses `--shadow-color-soft`, `--shadow-color-strong` and `--edge-width`.

- Don't combine `--edge` with a border. Set `border: 0` on a button that uses it, because `.button` has a transparent border that would move the dark edge inward.
- Keep a real border when the edge has its own color, such as a task chip in a Nod's color.
- A panel that touches the window keeps its `border-left` and uses the shadow without the edge.
- Leave the edge off images, because they cover the inside edge in dark. If other content fills the box, give the box 1 px of padding.
- Windows high contrast mode hides shadows. Add a new floating surface to the `forced-colors` rule in `styles.css` so it gets a border there.

## Icons and brand details

| Item               | Rule                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icon set           | Nod's own icons, and a few copied from [Phosphor](https://phosphoricons.com) for n8n workflows. All come from `src/web/ui/icons.tsx` with Phosphor's names, such as `TrashIcon` |
| Icon sizes         | Only the named sizes below. Page titles have no icon                                                                                                                            |
| Icon style         | Outline, with no fills except the composer's stop square; neutral color, pink for selected navigation, state colors on status icons                                             |
| Connected services | Logos keep their official colors                                                                                                                                                |
| Dot grid           | 24 px, only on the sign-in story and the empty conversation. Never in messages, tables, forms, app lists or Settings.                                                           |

An icon's `size` takes a name, not a number. The names live in `src/web/ui/icon-scale.ts`, and service and model logos use them too.

| Size  | Pixels | Use for                                                                                                                                                                       |
| ----- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `xs`  | 12     | Marks inside a small control or a line of small text                                                                                                                          |
| `sm`  | 14     | Small buttons, carets, inline details and compact rows                                                                                                                        |
| `nav` | 16     | Links in the app sidebar and the Settings sidebar, chat header and message buttons, search fields, icons and checks in action menus, and edit icons in Settings and schedules |
| `md`  | 20     | Buttons, rows and card headings. The default, so leave `size` out                                                                                                             |
| `lg`  | 24     | Service logos and attachments                                                                                                                                                 |
| `xl`  | 32     | Empty states and file previews                                                                                                                                                |
| `2xl` | 48     | One large mark, such as a finished setup                                                                                                                                      |

Icons have one weight. A Nod icon is a line 1.25 wide in its 16 by 16 box, set by `nodIcon` in `src/web/ui/core-icons.tsx`. The Phosphor drawings are in `src/web/ui/phosphor-icons.ts`.

Leave an icon out when the words beside it say the same thing, such as **Run now**, **Connected** or **Sending…**. Keep one on a button without text, on a warning, on the steps of a task and while a page loads. Files share one icon, because their name or type is shown next to it; only n8n workflows have their own.

Don't set an icon's width, height or stroke in CSS. To add a Nod icon, put its path, drawn in a 16 by 16 box, in `src/web/ui/nod-icons.ts` and wrap it with `nodIcon` in `src/web/ui/icons.tsx`. Don't install an icon package; `pnpm lint` fails when a file imports Phosphor or Lucide. The Icons page of the style guide, opened with `pnpm style-guide`, shows every icon, with a slider for the size and each name on hover. It lists the drawn icons under Nod. The n8n workflows group lists every icon the workflow preview and workflow files use, and an icon that is also used elsewhere appears under Nod too. The logo shown for a model provider without its own is `public/logos/server.svg`. Icons for workflow nodes are set in `src/web/components/n8n-node-icons.ts`.

The landing page uses n8n icons instead, except in its scripted copies of the app. Those show Nod icons from their own files in `docs/src/assets/preview/icons`, so update the file there when you change the same icon in the app.

Don't show a construction grid. Keep the existing reduced-motion behaviour. The brand guide doesn't define motion for product interfaces yet.

The sidebar is 96 px wide when collapsed and 224 px when expanded. Keep its 44 px Nod mark and navigation icons the same size and position through the width transition. Composer and chat header controls have 32 px targets, and the buttons shown when you point at a message have 24 px targets. All use 4 px gaps.

The sidebar toggle sits at the middle of its divider. Its rounded panel outline has a wider sidebar pane when open and a narrow inset when closed. Keep a 44 × 44 px target around the 32 × 32 px circular face. Reveal it near the edge after 120 ms, wait 300 ms before hiding it, and keep it visible through the sidebar transition. Keyboard focus and touch keep it available; reduced motion removes the animation and delays.

## Tooltips and shortcuts

Use `Button`'s `title` and `shortcut` props for action hints. Wrap other controls in `Tooltip` to share the same surface, spacing, and keyboard hint style. Tooltips appear 500 ms after the pointer rests on a control and disappear as soon as it leaves, with no fade in either direction. `TooltipProvider` sets that delay once for the whole app, so pass `delay` only for an exception. Moving straight from one control to its neighbor shows the next tooltip at once.

Set the `disabled` prop on `Tooltip` while its menu or panel is open. Check that the microphone hint stays clear of the actions on a small screen.

Show hints immediately on keyboard focus. Only show shortcuts that work on the current platform. Keep essential instructions visible without hovering.

Use `isPrimaryModifier` for Command on macOS and Control on Windows and Linux. Generate hints with `shortcutLabel` and accept only the modifiers the action supports.

## Shared tabs and action menus

Use `Tabs` for switching between related panels. Apps and workbook sheets use pills; Settings and diagnostics use the underline variant. The component owns selection, focus and arrow-key navigation. Pages own the content and can refuse a tab change while an edit needs saving. Keep page-specific tab styles to layout and spacing.

Use `ActionMenu` for a button that opens a list of actions or choices. It shares menu spacing, selection, disabled states, keyboard navigation, dismissal and focus return. Menus that open another way, such as the message, microphone, voice and sidebar bot menus, put `ActionMenuPopup` and `ActionMenuItem` inside a Base UI `ContextMenu` or `Menu`. Use `ActionMenuRadioItem` when one choice stays picked. Base UI handles the keyboard, dismissal and focus return, so don't add your own handlers for them.

Each control lives in its own file under `src/web/ui`, built on the matching Base UI primitive. Import it from that file. Use `Button` for actions and `ButtonLink` for links that look like buttons. A `Button` in a form needs `type="submit"` to submit it.

Use `SegmentedControl` for a short choice where one option is always on, such as a view or a setting, and `FilterChips` to narrow a list to one type. Both build on Base UI's `ToggleGroup` and `Toggle`, which you can use directly for other rows of pressed buttons. The arrow keys move along the row. Use a Base UI `RadioGroup` only when choosing an option doesn't send or move on right away, since its arrow keys pick as they move.

Short confirmations that leave on their own, such as a saved schedule or sent feedback, use a Base UI `Toast` manager, so they pause while hovered or focused and F6 reaches them. Notices that stay until the person acts, such as desktop updates, remain status panels.

Confirm a delete, disconnect, reset or discard with `AlertDialog` and `DialogContent` from `ui/dialog.tsx`. A click outside doesn't dismiss it, so the person answers with a button or Escape.

`DialogContent` spaces its direct children and a direct `form`, so don't set margins on a dialog's title, text, notices, fields or buttons. Put the buttons in `DialogActions`, with the main action last. A dialog that draws its own frame, such as Settings or an editor, passes `bare` and lays out its content itself.

Don't set a `z-index` on a dialog, menu, picker, popover or tooltip that opens outside `#root`, which is where Base UI's portals put them. `#root` is isolated, so a `z-index` inside the page never competes with these popups, and Base UI places each one after the one it opened from, so the newest is on top.

Two cases do need a `z-index`:

- **Toasts:** their portal stays mounted, so they use `z-index: 1` to stay above dialogs that open later.
- **Popups inside the page:** the feedback hint in `feedback-discovery.tsx` opens inside `#root` so that full-screen panels on phones can cover it. It competes with the page's own layers there, so its `z-index` keeps it above the sidebar and below those panels.

Use `Select` from `ui/select.tsx` for a short list where one option is picked, and place it in a `Field` so its label and hint reach the trigger. Turn on filtering with `filter` when the list has more than about 10 options or grows with the owner's data, such as time zones, models and files. Its value names what the list holds, such as `filter="time zones"`, and labels the search field above the options. Add `keywords` for search words that the label doesn't show, and `multiple` to pick several. A select fills its field or form, and in a `SettingRow` it is as wide as its chosen option. A row is as tall as the control that opened the menu, uses `--fill-hover` under the pointer, and marks the chosen option with a check. Form popovers, editor tools, emoji pickers and native system menus retain their own interaction rules.

<details>
<summary>Rules for each surface</summary>

| Surface                   | Rule                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Shell                     | Neutral sidebar, pink selection, quiet utility controls                                                            |
| Chat                      | Neutral received bubbles, pink sent bubbles, readable tables and files                                             |
| Composer                  | Clear boundary, visible focus, one pink send action                                                                |
| Scheduled work            | Shared title, row spacing and action height; each schedule contains its details and run history                    |
| Apps and channels         | Neutral cards, visible connection state, consistent controls                                                       |
| Vault                     | Clear selection, fields and error states; secure forms preserved; one summary line and the ways to add while empty |
| Usage                     | Standard setting rows and one split bar; activity in a subpage                                                     |
| Sign-in                   | Plain capability text, primary sign-in action, one inset story panel                                               |
| Onboarding                | Clear connection steps, no decorative grid behind fields                                                           |
| Credentials and approvals | Clear action hierarchy; origin and expiry preserved                                                                |
| File previews             | One panel beside the chat; quiet header actions; local scrolling                                                   |
| Native desktop setup      | Same palette and type scale as the web app                                                                         |

</details>

## Check your change in the running app

The test suite doesn't cover how the interface looks. Open it in a [test Nod](/contribute/test-nod/), which has no real data, and look at the change yourself.

```mermaid
flowchart TD
  change([Your UI change]):::accent --> data[Load synthetic data]
  data --> sizes[Light and dark,<br/>desktop and phone]
  sizes --> states[Menus, focus, errors,<br/>empty and full]
  states --> checks[Run the checks]
  checks --> report[Report UI and live<br/>checks separately]:::go
```

- Run `pnpm test-nod start`, then `pnpm test-nod check /usage` with your page. It saves wide, narrow and dark screenshots and fails on errors. Set any other size with `pnpm test-nod set viewport 724 784`.
- Run `pnpm run check:ui` to catch missing relative style sheet imports and classes or `@keyframes` that a component uses before they load. It also checks for conflicting selectors across independent sheets, including those loaded at startup.
- Run `pnpm style-guide`, or open `/style-guide.html` while `pnpm dev` runs, to see the colour tokens, the surfaces, each border on each surface, the text sizes, and every shared component with its variants and its hover, focus, pressed and disabled states, in light and dark. The style guide lives in `src/web/style-guide` and uses made-up data. Each component has its own page, and the sidebar groups the pages. Each group has its own file, and `pages.tsx` lists the groups and their pages. When you add a component to `src/web/ui`, add a page for it. Show a new variant as a section on its component's page. Production builds only include `index.html`, `chat.html` and `access.html`, so the style guide never ships.
- Check light and dark themes at desktop, tablet and phone sizes, on an unfolded foldable (about 724 × 784 px) and on a phone held sideways. The message box must stay visible in a long chat.
- Open menus and dialogs. Check selected tabs, keyboard focus, disabled controls, long text, tables and errors.
- Check empty and populated states.
- Check that you can scroll to the setup buttons in a short desktop window.
- Save a region and check that focus returns to the picker. Open the time zone list and press Tab. The list must close and focus must move to the next control. Check that the list includes UTC and the saved time zone.
- Use `trackResize` from `src/web/lib/track-resize.ts` for panel handles. Check the arrow keys and drag the handle. If the pointer loses capture, the panel must save the width only once.
- Confirm the fonts load, text contrast holds and the page doesn't scroll sideways.
- Run `pnpm run check`, `pnpm run test:integration` and `pnpm run build`. Add screenshots with synthetic data to your pull request.

## Related resources

- [Contribute to Nod](/contribute/)
- [Checks and tests](/contribute/checks-and-tests/)
- [Pull requests](/contribute/pull-requests/)
- [Write docs](/contribute/write-docs/)
