import { SearchPicker } from './search-picker';

const zones = Intl.supportedValuesOf?.('timeZone') ?? [];

export function TimeZonePicker({
  savedZone,
  ...props
}: {
  value: string;
  savedZone?: string;
  disabled?: boolean;
  readOnly?: boolean;
  labelledBy: string;
  onChange(value: string): void;
}) {
  const choices = [...new Set([savedZone ?? props.value, props.value, 'UTC', ...zones])].sort();
  return (
    <SearchPicker
      {...props}
      options={choices.map((zone) => ({
        value: zone,
        label: zone.replaceAll('_', ' '),
        keywords: zone,
      }))}
      noun="time zones"
    />
  );
}
