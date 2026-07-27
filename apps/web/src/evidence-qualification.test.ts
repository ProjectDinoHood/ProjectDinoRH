import { describe, expect, it } from 'vitest';
import {
  assetStatusExplanations,
  getObservationQualification,
  networkStatusExplanations,
  providerAgreementExplanations
} from './evidence-qualification.js';

describe('evidence qualification copy', () => {
  it('defines every asset status without resolving conflicts', () => {
    expect(assetStatusExplanations).toEqual({
      observed: 'Evidence is observed for the stated times and sources.',
      stale:
        'Evidence is stale. Check each observation time before relying on it.',
      disputed:
        'Sources disagree. Conflicting evidence remains visible and unresolved.',
      paused:
        'The asset is reported as paused. This does not determine legal ownership or transfer rights.',
      unavailable:
        'Current asset evidence is unavailable. Do not infer approval or current operational state.'
    });
  });

  it('defines every network and provider state', () => {
    expect(networkStatusExplanations).toEqual({
      healthy: 'Observation providers report a healthy network state.',
      degraded:
        'Network observation is degraded; displayed data may be incomplete or delayed.',
      unavailable: 'Network observation is unavailable.'
    });
    expect(providerAgreementExplanations).toEqual({
      agreed: 'Configured providers agree on the displayed observation.',
      disputed:
        'Configured providers disagree; the conflict remains unresolved.',
      unknown: 'Provider agreement has not been established.'
    });
  });

  it('qualifies both boolean response states without approval meaning', () => {
    expect(getObservationQualification(true)).toEqual({
      label: 'Passed',
      description:
        'Configured observation checks passed for this response. This is not an ownership or approval determination.'
    });
    expect(getObservationQualification(false)).toEqual({
      label: 'Not passed',
      description:
        'Configured observation checks did not pass. Treat this response as unavailable or incomplete.'
    });
  });
});
