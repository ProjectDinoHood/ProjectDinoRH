import type { AssetSummary, NetworkStatus } from '@project-dino/contracts';

export const assetStatusExplanations = {
  observed: 'Evidence is observed for the stated times and sources.',
  stale: 'Evidence is stale. Check each observation time before relying on it.',
  disputed:
    'Sources disagree. Conflicting evidence remains visible and unresolved.',
  paused:
    'The asset is reported as paused. This does not determine legal ownership or transfer rights.',
  unavailable:
    'Current asset evidence is unavailable. Do not infer approval or current operational state.'
} satisfies Record<AssetSummary['status'], string>;

export const networkStatusExplanations = {
  healthy: 'Observation providers report a healthy network state.',
  degraded:
    'Network observation is degraded; displayed data may be incomplete or delayed.',
  unavailable: 'Network observation is unavailable.'
} satisfies Record<NetworkStatus['status'], string>;

export const providerAgreementExplanations = {
  agreed: 'Configured providers agree on the displayed observation.',
  disputed: 'Configured providers disagree; the conflict remains unresolved.',
  unknown: 'Provider agreement has not been established.'
} satisfies Record<NetworkStatus['providerAgreement'], string>;

const observationQualifications = {
  passed: {
    label: 'Passed',
    description:
      'Configured observation checks passed for this response. This is not an ownership or approval determination.'
  },
  notPassed: {
    label: 'Not passed',
    description:
      'Configured observation checks did not pass. Treat this response as unavailable or incomplete.'
  }
} as const;

export function getObservationQualification(qualified: boolean) {
  return qualified
    ? observationQualifications.passed
    : observationQualifications.notPassed;
}
