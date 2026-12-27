import type { ReactNode } from 'react';

export const pages = [
  {
    id: 'foundations',
    title: 'Foundations',
    sections: [
      ['tokens', 'Colour tokens'],
      ['surfaces', 'Surfaces'],
      ['fills', 'Fills'],
      ['borders', 'Borders'],
      ['text-sizes', 'Text sizes'],
      ['brand', 'Brand and motion'],
      ['avatars', 'Avatars'],
      ['logos', 'ServiceLogo and FileGlyph'],
    ],
  },
  { id: 'icons', title: 'Icons', sections: [] },
  {
    id: 'controls',
    title: 'Controls',
    sections: [
      ['buttons', 'Button'],
      ['links', 'Text link'],
      ['inputs', 'Input and Field'],
      ['search', 'SearchField'],
      ['select', 'Select'],
      ['pickers', 'SearchPicker'],
      ['time', 'TimePicker'],
      ['inline-name', 'InlineName'],
      ['switch', 'Switch'],
      ['checkbox', 'Checkbox'],
      ['tabs', 'Tabs'],
      ['segmented', 'SegmentedControl'],
      ['filters', 'FilterChips'],
    ],
  },
  {
    id: 'overlays',
    title: 'Overlays',
    sections: [
      ['menus', 'ActionMenu'],
      ['dialogs', 'Dialog and AlertDialog'],
      ['tooltips', 'Tooltip'],
    ],
  },
  {
    id: 'feedback',
    title: 'Feedback',
    sections: [
      ['notices', 'Notice'],
      ['desktop-toast', 'Desktop toast'],
      ['status', 'Status marks'],
      ['loading', 'Loading and Skeleton'],
      ['setup-progress', 'SetupProgress'],
    ],
  },
  {
    id: 'cards',
    title: 'Cards and rows',
    sections: [
      ['action-card', 'ActionCard'],
      ['integration', 'IntegrationCard'],
      ['connect-row', 'ConnectRow'],
      ['setting-row', 'SettingRow'],
    ],
  },
] as const;

export type PageId = (typeof pages)[number]['id'];
type SectionId = (typeof pages)[number]['sections'][number][0];

const titles = new Map(pages.flatMap<readonly [string, string]>((page) => page.sections));

type State = 'default' | 'hover' | 'focus' | 'active' | 'disabled';
export const stateClass: Record<State, string | undefined> = {
  default: undefined,
  hover: 'pseudo-hover',
  focus: 'pseudo-focus pseudo-focus-visible pseudo-focus-within',
  active: 'pseudo-hover pseudo-active',
  disabled: undefined,
};
const interactiveStates: State[] = ['default', 'hover', 'focus', 'active', 'disabled'];

export function Section({
  id,
  source,
  children,
}: {
  id: SectionId;
  source: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="gallery-section" aria-labelledby={`${id}-title`}>
      <header className="gallery-section-header">
        <h2 id={`${id}-title`}>{titles.get(id)}</h2>
        <code>{source}</code>
      </header>
      {children}
    </section>
  );
}

export function Grid({ children, columns }: { children: ReactNode; columns?: number }) {
  return (
    <div
      className="gallery-grid"
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {children}
    </div>
  );
}

export function Cell({
  label,
  children,
  wide,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <figure className="gallery-cell" data-wide={wide || undefined}>
      <div className="gallery-stage">{children}</div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

export function StateRow({
  label,
  render,
  states = interactiveStates,
}: {
  label: string;
  render(state: State): ReactNode;
  states?: State[];
}) {
  return (
    <div className="gallery-state-row">
      <span className="gallery-row-label">{label}</span>
      {states.map((state) => (
        <div key={state} className="gallery-state">
          <div className="gallery-stage">{render(state)}</div>
          <span>{state}</span>
        </div>
      ))}
    </div>
  );
}

export const selectOptions = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
] as const;

export type Repeat = (typeof selectOptions)[number]['value'];
