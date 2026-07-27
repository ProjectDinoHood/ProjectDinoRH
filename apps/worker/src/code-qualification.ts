import { createHash } from 'node:crypto';
import type { MonitoringSignal } from './monitoring-evaluator.js';
import type { ObservationRegistryPort } from './observation-registry.js';
import type { RuntimeCodeEvidence } from './json-rpc-provider.js';

const bytecodePattern = /^0x(?:[a-fA-F0-9]{2})*$/;

export interface RuntimeCodeProviderPort {
  readCode: (
    contractAddress: string,
    blockNumber: bigint
  ) => Promise<RuntimeCodeEvidence>;
}

export interface QualifyRegisteredCodeInput {
  blockNumber: bigint;
  observedAt: Date;
  primary: RuntimeCodeProviderPort;
  registry: ObservationRegistryPort;
  secondary: RuntimeCodeProviderPort;
}

export interface CodeQualificationResult {
  qualified: boolean;
  signals: readonly MonitoringSignal[];
}

function evidenceId(
  networkId: string,
  assetId: string,
  manifestId: string,
  blockNumber: bigint
): string {
  const digest = createHash('sha256')
    .update(
      [networkId, assetId, manifestId, blockNumber.toString()].join('|'),
      'utf8'
    )
    .digest('hex')
    .slice(0, 32);
  return `evidence:code:${digest}`;
}

function validEvidence(
  evidence: RuntimeCodeEvidence,
  observedAt: number
): boolean {
  return (
    bytecodePattern.test(evidence.bytecode) &&
    Number.isFinite(evidence.checkedAt) &&
    evidence.checkedAt >= 0 &&
    evidence.checkedAt <= observedAt
  );
}

function bytecodeHash(bytecode: string): string {
  return createHash('sha256')
    .update(Buffer.from(bytecode.slice(2), 'hex'))
    .digest('hex');
}

export async function qualifyRegisteredCode(
  input: QualifyRegisteredCodeInput
): Promise<CodeQualificationResult> {
  if (input.blockNumber < 0n) {
    throw new Error('Code qualification block cannot be negative.');
  }
  if (!Number.isFinite(input.observedAt.getTime())) {
    throw new Error('Code qualification time is invalid.');
  }
  if (input.registry.targets.length < 1) {
    throw new Error('Code qualification registry is empty.');
  }

  const observedAt = input.observedAt.toISOString();
  const signals: MonitoringSignal[] = [];
  for (const target of input.registry.targets) {
    let state: 'matched' | 'mismatched' | 'unavailable';
    try {
      const [primary, secondary] = await Promise.all([
        input.primary.readCode(target.contractAddress, input.blockNumber),
        input.secondary.readCode(target.contractAddress, input.blockNumber)
      ]);
      if (
        !validEvidence(primary, input.observedAt.getTime()) ||
        !validEvidence(secondary, input.observedAt.getTime())
      ) {
        throw new Error('Runtime bytecode evidence is invalid.');
      }
      const primaryCode = primary.bytecode.toLowerCase();
      const secondaryCode = secondary.bytecode.toLowerCase();
      state =
        primaryCode !== '0x' &&
        primaryCode === secondaryCode &&
        bytecodeHash(primaryCode) === target.codeHash.toLowerCase()
          ? 'matched'
          : 'mismatched';
    } catch {
      state = 'unavailable';
    }
    signals.push({
      assetId: target.assetId,
      blockNumber: input.blockNumber.toString(),
      evidenceEventId: null,
      evidenceId: evidenceId(
        input.registry.networkId,
        target.assetId,
        target.manifestId,
        input.blockNumber
      ),
      manifestId: target.manifestId,
      networkId: input.registry.networkId,
      observedAt,
      state,
      type: 'code'
    });
  }

  return {
    qualified: signals.every((signal) => signal.state === 'matched'),
    signals: Object.freeze(signals.map((signal) => Object.freeze(signal)))
  };
}
