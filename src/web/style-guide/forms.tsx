import { useState } from 'react';
import { Button } from '../ui/button';
import { Field } from '../ui/field';
import { Input, Textarea } from '../ui/input';
import { SearchField } from '../ui/search-field';
import { Checkbox } from '../ui/checkbox';
import { Switch } from '../ui/switch';
import { TimePicker } from '../ui/time-picker';
import { TimeZonePicker } from '../ui/time-zone-picker';
import { InlineName } from '../components/inline-name';
import { MagnifyingGlassIcon } from '../ui/common-icons';
import Select from '../ui/select';
import {
  Cell,
  Grid,
  Section,
  StateRow,
  controlSizes,
  selectOptions,
  stateClass,
  type Repeat,
} from './parts';

const pickerOptions = [
  { value: 'europe/helsinki', label: 'Helsinki', keywords: 'finland' },
  { value: 'europe/berlin', label: 'Berlin', keywords: 'germany' },
  { value: 'america/new_york', label: 'New York', keywords: 'usa' },
  { value: 'asia/tokyo', label: 'Tokyo', keywords: 'japan' },
];

export function InputPage() {
  const [text, setText] = useState('Weekly review');
  const [search, setSearch] = useState('invoice');
  return (
    <>
      <Section title="States">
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
      </Section>
      <Section title="Sizes">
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
      </Section>
      <Section title="Variants">
        <Grid>
          <Cell label="Invalid">
            <Input aria-label="Invalid input" aria-invalid="true" defaultValue="not-an-email" />
          </Cell>
          <Cell label="Ghost">
            <Input aria-label="Ghost input" variant="ghost" placeholder="Search models" />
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
        </Grid>
      </Section>
      <Section title="In a Field">
        <Grid>
          <Cell label="Label" wide>
            <Field label="Task name">
              <Input value={text} onChange={(event) => setText(event.target.value)} />
            </Field>
          </Cell>
          <Cell label="Label and hint" wide>
            <Field label="Email" hint="Nod only uses it to send you summaries.">
              <Input type="email" placeholder="you@example.com" />
            </Field>
          </Cell>
          <Cell label="Textarea" wide>
            <Field label="Instructions">
              <Textarea rows={3} defaultValue="Summarise new invoices every Friday." />
            </Field>
          </Cell>
        </Grid>
      </Section>
    </>
  );
}

export function SearchFieldPage() {
  const [search, setSearch] = useState('invoice');
  return (
    <Section>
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
          <SearchField
            aria-label="Search disabled"
            placeholder="Search chats"
            disabled
            onClear={() => {}}
          />
        </Cell>
      </Grid>
    </Section>
  );
}

export function SelectPage() {
  const [zone, setZone] = useState('Europe/Helsinki');
  const [repeat, setRepeat] = useState<Repeat | ''>('weekly');
  const [city, setCity] = useState('europe/helsinki');
  const [cities, setCities] = useState(['europe/berlin', 'asia/tokyo']);
  return (
    <>
      <Section title="Basic">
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
      </Section>
      <Section title="With filter">
        <Grid>
          <Cell label="Single" wide>
            <Select
              options={pickerOptions}
              aria-label="City"
              filter="cities"
              value={city}
              onValueChange={setCity}
            />
          </Cell>
          <Cell label="Multiple" wide>
            <Select
              multiple
              options={pickerOptions}
              filter="cities"
              value={cities}
              aria-label="Cities"
              placeholder="Cities"
              onValueChange={setCities}
            />
          </Cell>
          <Cell label="With icon" wide>
            <Select
              options={pickerOptions}
              filter="cities"
              aria-label="City"
              value={city}
              onValueChange={setCity}
              icon={<MagnifyingGlassIcon size="sm" />}
            />
          </Cell>
          <Cell label="Disabled" wide>
            <Select
              options={pickerOptions}
              filter="cities"
              aria-label="City"
              value={city}
              onValueChange={() => {}}
              disabled
            />
          </Cell>
        </Grid>
      </Section>
      <Section title="TimeZonePicker">
        <Grid>
          <Cell label="With value" wide>
            <TimeZonePicker value={zone} onValueChange={setZone} />
          </Cell>
          <Cell label="Disabled" wide>
            <TimeZonePicker value="UTC" onValueChange={() => {}} disabled />
          </Cell>
        </Grid>
      </Section>
      <Section title="States">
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
    </>
  );
}

export function TimePickerPage() {
  const [time, setTime] = useState('09:30');
  return (
    <Section>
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
  );
}

export function CheckboxPage() {
  const [checked, setChecked] = useState(true);
  return (
    <Section>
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
  );
}

export function SwitchPage() {
  const [switchOn, setSwitchOn] = useState(true);
  return (
    <Section>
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
  );
}

export function InlineNamePage() {
  const [name, setName] = useState('Research helper');
  return (
    <Section>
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
  );
}
