import { useState } from 'react';
import { PageHeader } from '../components/page-title';
import { SubpageHeading, SubpageLink } from '../components/settings-subpage';
import { Button } from '../ui/button';
import { SearchField } from '../ui/search-field';
import { FilterChips } from '../ui/filter-chips';
import { SegmentedControl } from '../ui/segmented-control';
import { Tabs, TabsList } from '../ui/tabs';
import { CodeIcon, EyeIcon } from '../ui/icons';
import { Cell, Grid, Section, controlSizes } from './parts';

const viewOptions = [
  { value: 'preview', label: 'Preview', icon: <EyeIcon size="sm" aria-hidden="true" /> },
  { value: 'code', label: 'Code', icon: <CodeIcon size="sm" aria-hidden="true" /> },
] as const;
const filterOptions = [
  { value: 'login', label: 'Logins' },
  { value: 'card', label: 'Payments' },
] as const;
const tabItems = [
  { value: 'all', label: 'All', count: 12 },
  { value: 'running', label: 'Running', count: 2 },
  { value: 'done', label: 'Done' },
  { value: 'archived', label: 'Archived', disabled: true },
];

export function TabsPage() {
  const [tab, setTab] = useState('all');
  return (
    <Section>
      {(['pills', 'underline'] as const).flatMap((variant) =>
        (['sm', 'md'] as const).map((size) => (
          <Cell key={`${variant}-${size}`} label={`${variant} · ${size} · counts · disabled tab`}>
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList
                label={`Tabs ${variant} ${size}`}
                items={tabItems}
                variant={variant}
                size={size}
              />
            </Tabs>
          </Cell>
        )),
      )}
    </Section>
  );
}

export function SegmentedControlPage() {
  const [view, setView] = useState<'preview' | 'code'>('preview');
  return (
    <Section>
      {controlSizes.map((size) => (
        <Cell key={size} label={size}>
          <SegmentedControl
            aria-label={`View, ${size}`}
            size={size}
            value={view}
            options={viewOptions}
            onValueChange={setView}
          />
        </Cell>
      ))}
      <Grid>
        <Cell label="Icon only">
          <SegmentedControl
            aria-label="Icon view"
            iconOnly
            value={view}
            options={viewOptions}
            onValueChange={setView}
          />
        </Cell>
        <Cell label="Disabled">
          <SegmentedControl
            aria-label="Disabled view"
            disabled
            value="preview"
            options={viewOptions}
            onValueChange={setView}
          />
        </Cell>
      </Grid>
    </Section>
  );
}

export function FilterChipsPage() {
  const [filter, setFilter] = useState<'login' | 'card' | null>(null);
  return (
    <Section>
      <FilterChips
        label="Show one type"
        value={filter}
        options={filterOptions}
        onValueChange={setFilter}
      />
    </Section>
  );
}

export function PageHeaderPage() {
  const [search, setSearch] = useState('');
  return (
    <>
      <Section title="Default">
        <Grid columns={2}>
          <Cell label="Title only" wide>
            <PageHeader path="/usage" />
          </Cell>
          <Cell label="With subtitle" wide>
            <PageHeader path="/tasks" />
          </Cell>
        </Grid>
      </Section>
      <Section title="Large">
        <Grid columns={2}>
          <Cell label="Title only" wide>
            <PageHeader path="/channels" large />
          </Cell>
          <Cell label="With search" wide>
            <PageHeader path="/apps" large>
              <SearchField
                className="page-header-search"
                aria-label="Search apps"
                placeholder="Search apps"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onClear={() => setSearch('')}
              />
            </PageHeader>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

const subpagePath = '/style-guide.html#subpage';

export function SubpagePage() {
  return (
    <>
      <Section title="SubpageHeading">
        <SubpageHeading title="Blocked apps" parent="Computer use" parentPath={subpagePath} />
        <SubpageHeading title="Spending history" parent="Usage" parentPath={subpagePath}>
          <Button variant="ghost">Export</Button>
        </SubpageHeading>
      </Section>
      <Section title="SubpageLink">
        <div>
          <SubpageLink
            label="Blocked apps"
            description="Apps Nod never uses."
            value="None"
            path={subpagePath}
          />
          <SubpageLink
            label="Websites"
            description="Websites Nod can open in Chrome."
            value="12"
            path={subpagePath}
          />
        </div>
      </Section>
    </>
  );
}
