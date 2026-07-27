const monthNames = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const;

type EvidenceTimeProps =
  | { label: 'Observed'; value: string | null }
  | {
      label: 'As of' | 'Published' | 'Checked' | 'Opened' | 'Finalized';
      value: string;
    };

export function formatEvidenceTime(value: string): string {
  const date = new Date(value);
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = monthNames[date.getUTCMonth()];
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const hours = String(date.getUTCHours()).padStart(2, '0');
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}:${minutes} UTC`;
}

export function EvidenceTime({ label, value }: EvidenceTimeProps) {
  if (value === null) {
    return (
      <span className="text-sm text-zinc-500">
        Observation time unavailable
      </span>
    );
  }

  return (
    <span className="text-sm text-zinc-500">
      {label} <time dateTime={value}>{formatEvidenceTime(value)}</time>
    </span>
  );
}
