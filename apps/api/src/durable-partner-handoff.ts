import type { PartnerHandoff } from '@project-dino/contracts';
import type {
  PartnerHandoffRepositoryPort,
  PartnerHandoffSnapshot
} from '@project-dino/database';
import {
  transitionPartnerHandoff,
  verifyAndApplyPartnerCallback,
  type PartnerHandoffErrorFamily,
  type PartnerHandoffState,
  type PartnerHandoffTransition
} from './partner-callback-verifier.js';

export type DurablePartnerHandoffErrorFamily =
  PartnerHandoffErrorFamily | 'persistence_unavailable' | 'concurrent_conflict';

export type DurablePartnerHandoffResult =
  | Readonly<{
      ok: true;
      artifact: PartnerHandoff;
      persistence: 'stored' | 'unchanged';
    }>
  | Readonly<{
      ok: false;
      error: Readonly<{ family: DurablePartnerHandoffErrorFamily }>;
    }>;

export interface ApplyDurablePartnerHandoffCommandInput {
  expectedHandoffId: string;
  command: unknown;
  repository: PartnerHandoffRepositoryPort;
}

export interface ApplyDurablePartnerCallbackInput {
  expectedHandoffId: string;
  expectedTenantId: string;
  expectedKey: unknown;
  payload: unknown;
  envelope: unknown;
  now: Date;
  repository: PartnerHandoffRepositoryPort;
}

const timestampFields = [
  'issuedAt',
  'expiresAt',
  'redirectedAt',
  'unavailableAt',
  'expiredAt',
  'callbackIssuedAt',
  'callbackExpiresAt'
] as const;

function durableFailure(
  family: DurablePartnerHandoffErrorFamily
): DurablePartnerHandoffResult {
  return { ok: false, error: { family } };
}

function stateFromSnapshot(
  snapshot: PartnerHandoffSnapshot | null
): PartnerHandoffState {
  const handoffs = Object.create(null) as Record<string, PartnerHandoff>;
  const consumedCallbackNonces = Object.create(null) as Record<string, true>;

  if (snapshot) {
    handoffs[snapshot.artifact.handoffId] = snapshot.artifact;
    if (snapshot.consumedNonce) {
      const nonce = snapshot.consumedNonce;
      const nonceKey = JSON.stringify([
        nonce.partnerId,
        nonce.signerKeyId,
        nonce.callbackNonce
      ]);
      consumedCallbackNonces[nonceKey] = true;
    }
  }

  return { handoffs, consumedCallbackNonces };
}

function hasCanonicalTimestamps(artifact: PartnerHandoff): boolean {
  for (const field of timestampFields) {
    if (field in artifact) {
      const value = artifact[field as keyof PartnerHandoff];
      if (
        typeof value !== 'string' ||
        new Date(value).toISOString() !== value
      ) {
        return false;
      }
    }
  }
  return true;
}

async function persistAcceptedTransition(
  transition: PartnerHandoffTransition,
  expectedHandoffId: string,
  snapshot: PartnerHandoffSnapshot | null,
  repository: PartnerHandoffRepositoryPort
): Promise<DurablePartnerHandoffResult> {
  if (!transition.ok) return durableFailure(transition.error.family);
  if (
    transition.artifact.handoffId !== expectedHandoffId ||
    !hasCanonicalTimestamps(transition.artifact)
  ) {
    return durableFailure('invalid_input');
  }

  try {
    const persistence = await repository.commit({
      expected: snapshot?.artifact ?? null,
      artifact: transition.artifact
    });
    if (persistence === 'stored' || persistence === 'unchanged') {
      return { ok: true, artifact: transition.artifact, persistence };
    }
    return durableFailure(
      persistence === 'callback_replay'
        ? 'callback_replay'
        : 'concurrent_conflict'
    );
  } catch {
    return durableFailure('persistence_unavailable');
  }
}

export async function applyDurablePartnerHandoffCommand(
  input: ApplyDurablePartnerHandoffCommandInput
): Promise<DurablePartnerHandoffResult> {
  let snapshot: PartnerHandoffSnapshot | null;
  try {
    snapshot = await input.repository.load(input.expectedHandoffId);
  } catch {
    return durableFailure('persistence_unavailable');
  }

  const transition = transitionPartnerHandoff(
    stateFromSnapshot(snapshot),
    input.command
  );
  return persistAcceptedTransition(
    transition,
    input.expectedHandoffId,
    snapshot,
    input.repository
  );
}

export async function applyDurablePartnerCallback(
  input: ApplyDurablePartnerCallbackInput
): Promise<DurablePartnerHandoffResult> {
  let snapshot: PartnerHandoffSnapshot | null;
  try {
    snapshot = await input.repository.load(input.expectedHandoffId);
  } catch {
    return durableFailure('persistence_unavailable');
  }

  const transition = verifyAndApplyPartnerCallback(
    stateFromSnapshot(snapshot),
    {
      expectedHandoffId: input.expectedHandoffId,
      expectedTenantId: input.expectedTenantId,
      expectedKey: input.expectedKey,
      payload: input.payload,
      envelope: input.envelope,
      now: input.now
    }
  );
  return persistAcceptedTransition(
    transition,
    input.expectedHandoffId,
    snapshot,
    input.repository
  );
}
