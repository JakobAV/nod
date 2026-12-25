import { useState } from 'react';
import { Button, Field, Input, SearchField, Toggle, ToggleGroup } from '../ui/ui';
import { Checkbox, Switch } from '../ui/check-controls';
import { Tabs } from '../ui/tabs';
import { SearchPicker } from '../ui/search-picker';
import { TimePicker } from '../ui/time-picker';
import { InlineName } from '../components/inline-name';
import { PlusIcon, MagnifyingGlassIcon, TrashIcon } from '../ui/common-icons';
import Select from '../ui/select';
import { Section, Grid, Cell, StateRow, stateClass, selectOptions, type Repeat } from './parts';

const buttonVariants = ['default', 'secondary', 'outline', 'ghost', 'destructive'] as const;
const buttonSizes = ['default', 'sm', 'icon'] as const;
const pickerOptions = [
  { value: 'europe/helsinki', label: 'Helsinki', keywords: 'finland' },
  { value: 'europe/berlin', label: 'Berlin', keywords: 'germany' },
  { value: 'america/new_york', label: 'New York', keywords: 'usa' },
  { value: 'asia/tokyo', label: 'Tokyo', keywords: 'japan' },
];
const pickerLabels = {
  choose: 'Choose a city',
  search: 'Search cities',
  placeholder: 'Search…',
  clear: 'Clear search',
  list: 'Cities',
  empty: 'No matching city',
};
export function ControlsPage() {
  const [text, setText] = useState('Weekly review');
  const [search, setSearch] = useState('invoice');
  const [repeat, setRepeat] = useState<Repeat | ''>('weekly');
  const [switchOn, setSwitchOn] = useState(true);
  const [checked, setChecked] = useState(true);
  const [tab, setTab] = useState('all');
  const [toggles, setToggles] = useState(['bold']);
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
      <Section id="buttons" source="controls.tsx">
        <h3>Variants × sizes</h3>
        <div className="gallery-matrix">
          <span />
          {buttonSizes.map((size) => (
            <span key={size} className="gallery-row-label">
              {size}
            </span>
          ))}
          {buttonVariants.map((variant) => (
            <div key={variant} className="gallery-matrix-row">
              <span className="gallery-row-label">{variant}</span>
              {buttonSizes.map((size) => (
                <div key={size} className="gallery-stage">
                  <Button
                    variant={variant}
                    size={size}
                    aria-label={size === 'icon' ? 'Add' : undefined}
                  >
                    {size === 'icon' ? <PlusIcon /> : 'Save changes'}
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
            <Button variant="outline" render={<a href="#buttons" />}>
              Open docs
            </Button>
          </Cell>
          <Cell label="With tooltip and shortcut">
            <Button variant="ghost" size="icon" title="Search" shortcut="⌘K" aria-label="Search">
              <MagnifyingGlassIcon />
            </Button>
          </Cell>
          <Cell label="Disabled with tooltip">
            <Button disabled title="Connect an app first">
              Send
            </Button>
          </Cell>
          <Cell label="Destructive icon">
            <Button variant="destructive" size="icon" aria-label="Delete">
              <TrashIcon />
            </Button>
          </Cell>
        </Grid>
      </Section>

      <Section id="inputs" source="controls.tsx · password-input.tsx">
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
              <textarea
                className="input"
                rows={3}
                defaultValue="Summarise new invoices every Friday."
              />
            </Field>
          </Cell>
        </Grid>
      </Section>

      <Section id="search" source="ui.tsx">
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
            <SearchPicker
              options={pickerOptions}
              labels={pickerLabels}
              value={city}
              onChange={setCity}
            />
          </Cell>
          <Cell label="Multiple" wide>
            <SearchPicker
              multiple
              options={pickerOptions}
              labels={pickerLabels}
              value={cities}
              triggerLabel={`${cities.length} cities`}
              onChange={setCities}
            />
          </Cell>
          <Cell label="With icon" wide>
            <SearchPicker
              options={pickerOptions}
              labels={pickerLabels}
              value={city}
              onChange={setCity}
              icon={<MagnifyingGlassIcon />}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <SearchPicker
              options={pickerOptions}
              labels={pickerLabels}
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
              id="time-24"
              label="Time"
              format={{ locale: 'en-GB', hourCycle: 'h23', timeZone: 'UTC' }}
              value={time}
              onChange={setTime}
            />
          </Cell>
          <Cell label="12-hour" wide>
            <TimePicker
              id="time-12"
              label="Time"
              format={{ locale: 'en-US', hourCycle: 'h12', timeZone: 'UTC' }}
              value={time}
              onChange={setTime}
            />
          </Cell>
          <Cell label="Invalid" wide>
            <TimePicker
              id="time-invalid"
              label="Time"
              format={{ locale: 'en-GB', hourCycle: 'h23', timeZone: 'UTC' }}
              value="07:15"
              invalid
              onChange={() => {}}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <TimePicker
              id="time-disabled"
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

      <Section id="checks" source="check-controls.tsx">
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
        <StateRow
          label="Indeterminate"
          states={['default', 'hover', 'disabled']}
          render={(state) => (
            <Checkbox
              aria-label={`Indeterminate ${state}`}
              className={stateClass[state]}
              indeterminate
              disabled={state === 'disabled'}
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
          (['default', 'compact'] as const).map((size) => (
            <Cell
              key={`${variant}-${size}`}
              label={`${variant} · ${size} · counts · disabled tab`}
              wide
            >
              <Tabs
                id={`tabs-${variant}-${size}`}
                panelId="tabs-panel"
                label={`Tabs ${variant} ${size}`}
                items={tabItems}
                value={tab}
                onValueChange={setTab}
                variant={variant}
                size={size}
              />
            </Cell>
          )),
        )}
        <div id="tabs-panel" hidden />
      </Section>

      <Section id="toggles" source="ui.tsx">
        <Grid>
          <Cell label="Single choice" wide>
            <ToggleGroup
              aria-label="View"
              className="gallery-toggle"
              value={[tab]}
              onValueChange={([next]) => next && setTab(next)}
            >
              <Toggle value="all">All</Toggle>
              <Toggle value="running">Running</Toggle>
              <Toggle value="done">Done</Toggle>
            </ToggleGroup>
          </Cell>
          <Cell label="Multiple choice" wide>
            <ToggleGroup
              aria-label="Formatting"
              className="gallery-toggle"
              multiple
              value={toggles}
              onValueChange={setToggles}
            >
              <Toggle value="bold">Bold</Toggle>
              <Toggle value="italic">Italic</Toggle>
              <Toggle value="underline">Underline</Toggle>
            </ToggleGroup>
          </Cell>
          <Cell label="Disabled" wide>
            <ToggleGroup
              aria-label="Disabled view"
              className="gallery-toggle"
              disabled
              value={['all']}
            >
              <Toggle value="all">All</Toggle>
              <Toggle value="done">Done</Toggle>
            </ToggleGroup>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}
