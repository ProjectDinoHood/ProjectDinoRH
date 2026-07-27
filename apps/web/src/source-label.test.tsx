import type { SourceLabel } from '@project-dino/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { SourceLabelBadge } from './source-label.js';
import * as sourceLabelModule from './source-label.js';

const sourceLabels: Array<[SourceLabel, string, string]> = [
  [
    'observed_onchain',
    'Observed on-chain',
    'Observed from the named chain and contract for the stated scope and as-of time.'
  ],
  [
    'declared_by_issuer',
    'Declared by issuer',
    'A statement published by the issuer; it is not an on-chain observation.'
  ],
  [
    'attested_by_partner',
    'Attested by partner',
    'An attestation limited to the named partner, stated scope, and as-of time.'
  ],
  [
    'attested_by_recordkeeper',
    'Attested by recordkeeper',
    'An attestation limited to the named recordkeeper, stated scope, and as-of time.'
  ],
  [
    'derived_by_project_dino',
    'Derived by PROJECT DINO',
    'A PROJECT DINO calculation based on cited inputs; it is not a source attestation.'
  ],
  [
    'open_finding',
    'Open finding',
    'An unresolved finding, not a final conclusion.'
  ],
  [
    'resolved_finding',
    'Resolved finding',
    'A finding resolved through the published process using cited evidence.'
  ]
];

afterEach(cleanup);

const SourceLegend = (sourceLabelModule as { SourceLegend?: ComponentType })
  .SourceLegend;

function renderLegend() {
  expect(SourceLegend).toBeDefined();
  if (!SourceLegend) {
    throw new Error('SourceLegend is missing');
  }
  return render(<SourceLegend />);
}

describe('source labels', () => {
  it('renders every source value with exact visible text', () => {
    render(
      <>
        {sourceLabels.map(([source]) => (
          <SourceLabelBadge key={source} source={source} />
        ))}
      </>
    );

    for (const [, label] of sourceLabels) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('exposes an always-visible legend by accessible name', () => {
    renderLegend();

    expect(
      screen.getByRole('region', { name: 'How source labels work' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /Source labels identify provenance, not universal legal validity/
      )
    ).toBeInTheDocument();
  });

  it('explains every source label with its exact description', () => {
    renderLegend();

    for (const [, , description] of sourceLabels) {
      expect(
        screen.getByText(description, { exact: true })
      ).toBeInTheDocument();
    }
  });

  it('does not present prohibited universal claims', () => {
    const { container } = renderLegend();

    expect(container).not.toHaveTextContent(
      /\b(?:verified|official|compliant|approved)\b/i
    );
  });
});
