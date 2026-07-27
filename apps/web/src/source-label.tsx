import type { SourceLabel } from '@project-dino/contracts';

type SourceLabelDefinition = {
  label: string;
  description: string;
};

const sourceLabels: Record<SourceLabel, SourceLabelDefinition> = {
  observed_onchain: {
    label: 'Observed on-chain',
    description:
      'Observed from the named chain and contract for the stated scope and as-of time.'
  },
  declared_by_issuer: {
    label: 'Declared by issuer',
    description:
      'A statement published by the issuer; it is not an on-chain observation.'
  },
  attested_by_partner: {
    label: 'Attested by partner',
    description:
      'An attestation limited to the named partner, stated scope, and as-of time.'
  },
  attested_by_recordkeeper: {
    label: 'Attested by recordkeeper',
    description:
      'An attestation limited to the named recordkeeper, stated scope, and as-of time.'
  },
  derived_by_project_dino: {
    label: 'Derived by PROJECT DINO',
    description:
      'A PROJECT DINO calculation based on cited inputs; it is not a source attestation.'
  },
  open_finding: {
    label: 'Open finding',
    description: 'An unresolved finding, not a final conclusion.'
  },
  resolved_finding: {
    label: 'Resolved finding',
    description:
      'A finding resolved through the published process using cited evidence.'
  }
};

const sourceLabelEntries = Object.entries(sourceLabels) as Array<
  [SourceLabel, SourceLabelDefinition]
>;

export function SourceLabelBadge({ source }: { source: SourceLabel }) {
  return (
    <span className="inline-flex rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-zinc-300">
      {sourceLabels[source].label}
    </span>
  );
}

export function SourceLegend() {
  return (
    <section
      aria-labelledby="source-legend-heading"
      className="rounded-2xl border border-white/10 bg-white/[0.035] p-6"
    >
      <div className="max-w-3xl">
        <p className="mb-2 text-sm font-semibold uppercase tracking-[0.18em] text-lime-300">
          Evidence guide
        </p>
        <h2
          className="m-0 text-2xl font-semibold text-white"
          id="source-legend-heading"
        >
          How source labels work
        </h2>
        <p className="mb-0 mt-3 leading-7 text-zinc-400">
          Source labels identify provenance, not universal legal validity. Read
          each label with its stated scope and as-of time.
        </p>
      </div>
      <dl className="mb-0 mt-6 grid gap-4 md:grid-cols-2">
        {sourceLabelEntries.map(([source, definition]) => (
          <div
            className="rounded-xl border border-white/10 bg-black/20 p-4"
            key={source}
          >
            <dt>
              <SourceLabelBadge source={source} />
            </dt>
            <dd className="mb-0 ml-0 mt-3 text-sm leading-6 text-zinc-400">
              {definition.description}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
