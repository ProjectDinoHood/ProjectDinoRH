import type { SourceLabel } from '@project-dino/contracts';

const sourceNames: Record<SourceLabel, string> = {
  observed_onchain: 'Observed on-chain',
  declared_by_issuer: 'Declared by issuer',
  attested_by_partner: 'Attested by partner',
  attested_by_recordkeeper: 'Attested by recordkeeper',
  derived_by_project_dino: 'Derived by Project Dino',
  open_finding: 'Open finding',
  resolved_finding: 'Resolved finding'
};

export function sourceName(source: SourceLabel) {
  return sourceNames[source];
}

export function formatDateTime(value: string) {
  return new Intl.DateTimeFormat('en', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short'
  }).format(new Date(value));
}

export function titleCase(value: string) {
  return value
    .replaceAll('_', ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}
