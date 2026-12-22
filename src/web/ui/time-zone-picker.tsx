import { SearchPicker } from './search-picker';

const timeZoneLabels = {
  choose: 'Choose time zone',
  search: 'Search time zones',
  placeholder: 'Search city or time zone',
  clear: 'Clear time zone search',
  list: 'Time zones',
  empty: 'No time zones found.',
};

const zones = Intl.supportedValuesOf?.('timeZone') ?? [];

export function TimeZonePicker({
  savedZone,
  ...props
}: {
  value: string;
  savedZone?: string;
  disabled?: boolean;
  labelledBy: string;
  onChange(value: string): void;
}) {
  const choices = [...new Set([savedZone ?? props.value, props.value, 'UTC', ...zones])].sort();
  return (
    <SearchPicker
      {...props}
      options={choices.map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }))}
      labels={timeZoneLabels}
    />
  );
}
