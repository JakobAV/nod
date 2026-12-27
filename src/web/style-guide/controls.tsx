import { useState } from 'react';
import { Button, ButtonLink } from '../ui/button';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { FilterChips } from '../ui/filter-chips';
import { SearchField } from '../ui/search-field';
import { SegmentedControl } from '../ui/segmented-control';
import { Checkbox } from '../ui/checkbox';
import { Switch } from '../ui/switch';
import { Tabs, TabsList } from '../ui/tabs';
import { SearchPicker } from '../ui/search-picker';
import { TimePicker } from '../ui/time-picker';
import { InlineName } from '../components/inline-name';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon } from '../ui/common-icons';
import { CodeIcon, EyeIcon } from '../ui/icons';
import Select from '../ui/select';
import { Section, Grid, Cell, StateRow, stateClass, selectOptions, type Repeat } from './parts';

const buttonVariants = ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const;
const controlSizes = ['sm', 'md', 'lg'] as const;
const viewOptions = [
  { value: 'preview', label: 'Preview', icon: <EyeIcon size="sm" aria-hidden="true" /> },
  { value: 'code', label: 'Code', icon: <CodeIcon size="sm" aria-hidden="true" /> },
] as const;
const filterOptions = [
  { value: 'login', label: 'Logins' },
  { value: 'card', label: 'Payments' },
] as const;
const pickerOptions = [
  { value: 'europe/helsinki', label: 'Helsinki', keywords: 'finland' },
  { value: 'europe/berlin', label: 'Berlin', keywords: 'germany' },
  { value: 'america/new_york', label: 'New York', keywords: 'usa' },
  { value: 'asia/tokyo', label: 'Tokyo', keywords: 'japan' },
];
export function ControlsPage() {
  const [view, setView] = useState<'preview' | 'code'>('preview');
  const [filter, setFilter] = useState<'login' | 'card' | null>(null);
  const [text, setText] = useState('Weekly review');
  const [search, setSearch] = useState('invoice');
  const [repeat, setRepeat] = useState<Repeat | ''>('weekly');
  const [switchOn, setSwitchOn] = useState(true);
  const [checked, setChecked] = useState(true);
  const [tab, setTab] = useState('all');
  const [city, setCity] = useState('europe/helsinki');
  const [cities, setCities] = useState(['europe/berlin', 'asia/tokyo']);
  const [time, setTime] = useState('09:30');
  const [name, setName] = useState('Research helper');
  const tabItems = [
    { value: 'all', label: 'All', count: 12 },
    { value: 'running', label: 'Running', count: 2 },
    { value: 'done', label: 'Done' },
    { value: 'archived', label: 'Archived', disabled: true },
  ];
  return (
    <>
      <Section id="buttons" source="button.tsx">
        <h3>Variants × sizes</h3>
        <div className="gallery-matrix">
          <span />
          {controlSizes.map((size) => (
            <span key={size} className="gallery-row-label">
              {size}
            </span>
          ))}
          {buttonVariants.map((variant) => (
            <div key={variant} className="gallery-matrix-row">
              <span className="gallery-row-label">{variant}</span>
              {controlSizes.map((size) => (
                <div key={size} className="gallery-stage" data-size={size}>
                  <Button variant={variant}>Save</Button>
                  <Button variant={variant} square aria-label="Add">
                    <PlusIcon />
                  </Button>
                </div>
              ))}
            </div>
          ))}
        </div>
        <h3>States</h3>
        {buttonVariants.map((variant) => (
          <StateRow
            key={variant}
            label={variant}
            render={(state) => (
              <Button
                variant={variant}
                className={stateClass[state]}
                disabled={state === 'disabled'}
              >
                Save changes
              </Button>
            )}
          />
        ))}
        <h3>Content</h3>
        <Grid>
          <Cell label="Leading icon">
            <Button>
              <PlusIcon /> New task
            </Button>
          </Cell>
          <Cell label="Busy">
            <Button disabled>Saving…</Button>
          </Cell>
          <Cell label="Rendered as link">
            <ButtonLink variant="outline" href="#buttons">
              Open docs
            </ButtonLink>
          </Cell>
          <Cell label="With tooltip and shortcut">
            <Button variant="ghost" square title="Search" shortcut="⌘K" aria-label="Search">
              <MagnifyingGlassIcon />
            </Button>
          </Cell>
          <Cell label="Disabled with tooltip">
            <Button disabled title="Connect an app first">
              Send
            </Button>
          </Cell>
          <Cell label="Destructive icon">
            <Button variant="destructive" square aria-label="Delete">
              <TrashIcon />
            </Button>
          </Cell>
        </Grid>
      </Section>

      <Section id="links" source="text-link.css">
        <Grid>
          <Cell label="In text">
            <p>
              Talk with other Nod users on <a href="#links">Discord</a>.
            </p>
          </Cell>
          <Cell label="In secondary text">
            <p style={{ color: 'var(--color-text-tertiary)' }}>
              Talk with other Nod users on <a href="#links">Discord</a>.
            </p>
          </Cell>
          <Cell label="Button as link">
            <button type="button" className="text-link">
              Show all
            </button>
          </Cell>
          <Cell label="Disabled button">
            <button type="button" className="text-link" disabled>
              Show all
            </button>
          </Cell>
        </Grid>
      </Section>

      <Section id="inputs" source="input.tsx · field.tsx · password-input.tsx">
        <StateRow
          label="Input"
          render={(state) => (
            <Input
              aria-label={`Input ${state}`}
              className={stateClass[state]}
              disabled={state === 'disabled'}
              defaultValue="Weekly review"
            />
          )}
        />
        {controlSizes.map((size) => (
          <div key={size} className="gallery-stage gallery-stage-fields" data-size={size}>
            <Input aria-label={`Input ${size}`} defaultValue="Weekly review" />
            <Input aria-label={`Password ${size}`} type="password" defaultValue="synthetic" />
            <SearchField
              aria-label={`Search ${size}`}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onClear={() => setSearch('')}
            />
            <Button>Save</Button>
          </div>
        ))}
        <StateRow
          label="Placeholder"
          states={['default', 'hover', 'focus', 'disabled']}
          render={(state) => (
            <Input
              aria-label={`Placeholder ${state}`}
              className={stateClass[state]}
              disabled={state === 'disabled'}
              placeholder="Name your task"
            />
          )}
        />
        <Grid>
          <Cell label="Invalid">
            <Input aria-label="Invalid input" aria-invalid="true" defaultValue="not-an-email" />
          </Cell>
          <Cell label="Read only">
            <Input aria-label="Read only input" readOnly defaultValue="owner@example.com" />
          </Cell>
          <Cell label="Password (reveal toggle)">
            <Input aria-label="Password" type="password" defaultValue="synthetic-secret" />
          </Cell>
          <Cell label="Password disabled">
            <Input
              aria-label="Password disabled"
              type="password"
              defaultValue="synthetic"
              disabled
            />
          </Cell>
          <Cell label="Field with label" wide>
            <Field label="Task name">
              <Input value={text} onChange={(event) => setText(event.target.value)} />
            </Field>
          </Cell>
          <Cell label="Field with hint" wide>
            <Field label="Email" hint="Nod only uses it to send you summaries.">
              <Input type="email" placeholder="you@example.com" />
            </Field>
          </Cell>
          <Cell label="Field with textarea" wide>
            <Field label="Instructions">
              <Textarea rows={3} defaultValue="Summarise new invoices every Friday." />
            </Field>
          </Cell>
        </Grid>
      </Section>

      <Section id="search" source="search-field.tsx">
        <Grid>
          <Cell label="Empty" wide>
            <SearchField
              aria-label="Search empty"
              placeholder="Search chats"
              value=""
              onChange={() => {}}
              onClear={() => {}}
            />
          </Cell>
          <Cell label="With value and clear" wide>
            <SearchField
              aria-label="Search"
              placeholder="Search chats"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onClear={() => setSearch('')}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <SearchField aria-label="Search disabled" placeholder="Search chats" disabled />
          </Cell>
        </Grid>
      </Section>

      <Section id="select" source="select.tsx">
        <Grid>
          <Cell label="With value">
            <Select
              aria-label="Repeat"
              options={selectOptions}
              value={repeat}
              onValueChange={setRepeat}
            />
          </Cell>
          <Cell label="Placeholder">
            <Select
              aria-label="Repeat placeholder"
              options={selectOptions}
              value=""
              placeholder="Choose…"
              onValueChange={() => {}}
            />
          </Cell>
          <Cell label="Disabled">
            <Select
              aria-label="Repeat disabled"
              options={selectOptions}
              value="daily"
              disabled
              onValueChange={() => {}}
            />
          </Cell>
          <Cell label="With tooltip">
            <Select
              aria-label="Repeat tooltip"
              title="How often it runs"
              options={selectOptions}
              value="monthly"
              onValueChange={() => {}}
            />
          </Cell>
          {(['sm', 'lg'] as const).map((size) => (
            <Cell key={size} label={`Size ${size}`}>
              <Select
                size={size}
                aria-label={`Repeat ${size}`}
                options={selectOptions}
                value={repeat}
                onValueChange={setRepeat}
              />
            </Cell>
          ))}
          <Cell label="Plain">
            <Select
              plain
              aria-label="Repeat plain"
              options={selectOptions}
              value={repeat}
              onValueChange={setRepeat}
            />
          </Cell>
          <Cell label="Inside Field" wide>
            <Field label="Repeat">
              <Select options={selectOptions} value={repeat} onValueChange={setRepeat} />
            </Field>
          </Cell>
        </Grid>
        <StateRow
          label="Trigger"
          states={['default', 'hover', 'focus']}
          render={(state) => (
            <Select
              aria-label={`Select ${state}`}
              className={stateClass[state]}
              options={selectOptions}
              value="daily"
              onValueChange={() => {}}
            />
          )}
        />
      </Section>

      <Section id="pickers" source="search-picker.tsx">
        <Grid>
          <Cell label="Single" wide>
            <SearchPicker options={pickerOptions} noun="cities" value={city} onChange={setCity} />
          </Cell>
          <Cell label="Multiple" wide>
            <SearchPicker
              multiple
              options={pickerOptions}
              noun="cities"
              value={cities}
              triggerLabel={`${cities.length} cities`}
              onChange={setCities}
            />
          </Cell>
          <Cell label="With icon" wide>
            <SearchPicker
              options={pickerOptions}
              noun="cities"
              value={city}
              onChange={setCity}
              icon={<MagnifyingGlassIcon />}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <SearchPicker
              options={pickerOptions}
              noun="cities"
              value={city}
              onChange={() => {}}
              disabled
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="time" source="time-picker.tsx">
        <Grid>
          <Cell label="24-hour" wide>
            <TimePicker
              label="Time"
              format={{ locale: 'en-GB', hourCycle: 'h23', timeZone: 'UTC' }}
              value={time}
              onChange={setTime}
            />
          </Cell>
          <Cell label="12-hour" wide>
            <TimePicker
              label="Time"
              format={{ locale: 'en-US', hourCycle: 'h12', timeZone: 'UTC' }}
              value={time}
              onChange={setTime}
            />
          </Cell>
          <Cell label="Invalid" wide>
            <TimePicker
              label="Time"
              format={{ locale: 'en-GB', hourCycle: 'h23', timeZone: 'UTC' }}
              value="07:15"
              invalid
              onChange={() => {}}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <TimePicker
              label="Time"
              format={{ locale: 'en-GB', hourCycle: 'h23', timeZone: 'UTC' }}
              value="18:00"
              disabled
              onChange={() => {}}
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="inline-name" source="inline-name.tsx">
        <Grid>
          <Cell label="Saves (click to edit)" wide>
            <InlineName value={name} label="name" save={async (next) => setName(next)} />
          </Cell>
          <Cell label="Save fails (shows error)" wide>
            <InlineName
              value="Inbox helper"
              label="name"
              save={() =>
                Promise.reject(new Error('The server refused the name: 409 already taken.'))
              }
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="switch" source="switch.tsx">
        <StateRow
          label="Switch off"
          render={(state) => (
            <Switch
              aria-label={`Switch off ${state}`}
              className={stateClass[state]}
              checked={false}
              disabled={state === 'disabled'}
              onCheckedChange={() => {}}
            />
          )}
        />
        <StateRow
          label="Switch on"
          render={(state) => (
            <Switch
              aria-label={`Switch on ${state}`}
              className={stateClass[state]}
              checked
              disabled={state === 'disabled'}
              onCheckedChange={() => {}}
            />
          )}
        />
        <Grid>
          <Cell label="Interactive switch">
            <Switch
              aria-label="Interactive switch"
              checked={switchOn}
              onCheckedChange={setSwitchOn}
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="checkbox" source="checkbox.tsx">
        <StateRow
          label="Checkbox"
          render={(state) => (
            <Checkbox
              aria-label={`Checkbox ${state}`}
              className={stateClass[state]}
              disabled={state === 'disabled'}
            />
          )}
        />
        <StateRow
          label="Checked"
          render={(state) => (
            <Checkbox
              aria-label={`Checked ${state}`}
              className={stateClass[state]}
              checked
              disabled={state === 'disabled'}
            />
          )}
        />
        <Grid>
          <Cell label="Interactive checkbox">
            <Checkbox
              aria-label="Interactive checkbox"
              checked={checked}
              onCheckedChange={setChecked}
            />
          </Cell>
        </Grid>
      </Section>

      <Section id="tabs" source="tabs.tsx">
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

      <Section id="segmented" source="segmented-control.tsx">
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

      <Section id="filters" source="filter-chips.tsx">
        <FilterChips
          label="Show one type"
          value={filter}
          options={filterOptions}
          onValueChange={setFilter}
        />
      </Section>
    </>
  );
}
