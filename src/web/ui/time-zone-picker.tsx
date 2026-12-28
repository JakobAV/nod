import Select from './select';

const zones = Intl.supportedValuesOf?.('timeZone') ?? [];

export function TimeZonePicker({
  savedZone,
  ...props
}: {
  value: string;
  savedZone?: string;
  disabled?: boolean;
  readOnly?: boolean;
  'aria-labelledby'?: string;
  onValueChange(value: string): void;
}) {
  const choices = [...new Set([savedZone ?? props.value, props.value, 'UTC', ...zones])].sort();
  return (
    <Select
      {...props}
      options={choices.map((zone) => ({
        value: zone,
        label: zone.replaceAll('_', ' '),
        keywords: zone,
      }))}
      filter="time zones"
    />
  );
}
