import { useState } from 'react';
import { Combobox } from '@base-ui/react/combobox';
import { Button } from './button';
import { CheckIcon, CaretDownIcon } from './common-icons';
import { Field } from './field';
import { formatClockTime, usesTwelveHourClock, type DateFormat } from '../lib/date-format';
import './select.css';
import './time-picker.css';

const quarterHours = Array.from(
  { length: 96 },
  (_, index) =>
    `${String(Math.floor(index / 4)).padStart(2, '0')}:${String((index % 4) * 15).padStart(2, '0')}`,
);

function parseTime(text: string, current: string, twelveHour: boolean) {
  const match = /^(\d{1,2}?)(?:[:.]?([0-5]\d))?\s*(?:([ap])\.?\s?m\.?)?$/i.exec(
    text.normalize('NFKC').trim(),
  );
  if (!match) return;
  const [, hours, minutes = '00', marker] = match;
  let hour = Number(hours);
  if (marker || (twelveHour && hour >= 1 && hour <= 12)) {
    if (hour < 1 || hour > 12) return;
    const afternoon = marker ? marker.toLowerCase() === 'p' : Number(current.slice(0, 2)) >= 12;
    hour = (hour % 12) + (afternoon ? 12 : 0);
  }
  return hour < 24 ? `${String(hour).padStart(2, '0')}:${minutes}` : undefined;
}

export function TimePicker({
  label,
  format,
  value,
  onChange,
  disabled,
  invalid,
}: {
  label: string;
  format: DateFormat;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const shown = formatClockTime(value, format);
  const [draft, setDraft] = useState<string>();
  const commit = () => {
    if (draft === undefined) return;
    const next = parseTime(draft, value, usesTwelveHourClock(format));
    setDraft(undefined);
    if (next && next !== value) onChange(next);
  };
  return (
    <Field label={label}>
      <Combobox.Root
        items={[...new Set([...quarterHours, value])].sort()}
        value={value}
        onValueChange={(next) => {
          setDraft(undefined);
          if (next && next !== value) onChange(next);
        }}
        itemToStringLabel={(time) => formatClockTime(time, format)}
        inputValue={draft ?? shown}
        onInputValueChange={(text, details) => {
          if (details.reason === 'input-change') setDraft(text);
        }}
        filter={null}
        disabled={disabled}
      >
        <Combobox.InputGroup className="time-picker">
          <Combobox.Input
            className="input"
            aria-invalid={invalid || undefined}
            onFocus={(event) => event.currentTarget.select()}
            onBlur={commit}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text');
              const next = /\d[:.]\d\d/.test(text) && parseTime(text, value, false);
              if (!next) return;
              event.preventDefault();
              setDraft(undefined);
              if (next !== value) onChange(next);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setDraft(undefined);
              if (
                event.key === 'Enter' &&
                !event.currentTarget.hasAttribute('aria-activedescendant')
              )
                commit();
            }}
          />
          <Combobox.Trigger
            render={<Button variant="ghost" square size="sm" />}
            aria-label={`${label}: show times`}
          >
            <CaretDownIcon size="sm" />
          </Combobox.Trigger>
        </Combobox.InputGroup>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={6} collisionPadding={12}>
            <Combobox.Popup className="menu select-popup time-picker-popup">
              <Combobox.List className="select-list">
                {(time: string) => (
                  <Combobox.Item key={time} value={time} className="menu-item select-item">
                    {formatClockTime(time, format)}
                    <Combobox.ItemIndicator
                      className="select-check"
                      render={<CheckIcon size="sm" />}
                    />
                  </Combobox.Item>
                )}
              </Combobox.List>
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </Field>
  );
}
