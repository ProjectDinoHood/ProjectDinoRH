import { createHash } from 'node:crypto';
import {
  partnerCallbackPayloadSchema,
  preparedPartnerHandoffSchema,
  publicIdentifierSchema,
  type PreparedPartnerHandoff
} from '@project-dino/contracts';
import type { PartnerHandoffRepositoryPort } from '@project-dino/database';
import { z } from 'zod';
import {
  applyDurablePartnerCallback,
  applyDurablePartnerHandoffCommand,
  type DurablePartnerHandoffResult
} from './durable-partner-handoff.js';
import {
  createPartnerCallbackSignatureMessage,
  hashPartnerCallbackPayload
} from './partner-callback-verifier.js';

export interface PartnerCallbackSignerPort {
  sign(message: Buffer): Promise<string>;
}

export type LocalSyntheticPartnerOutcome =
  | Readonly<{
      status: 'completed';
      callbackNonce: string;
      opaquePartnerReference: string;
    }>
  | Readonly<{ status: 'declined'; callbackNonce: string }>
  | Readonly<{ status: 'cancelled'; callbackNonce: string }>
  | Readonly<{ status: 'unavailable' }>;

export interface RunLocalSyntheticPartnerHandoffInput {
  handoff: PreparedPartnerHandoff;
  rawStateToken: string;
  outcome: LocalSyntheticPartnerOutcome;
  clock: () => Date;
  signer: PartnerCallbackSignerPort;
  trustedKey: unknown;
  repository: PartnerHandoffRepositoryPort;
}

const localSyntheticPartnerOutcomeSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('completed'),
      callbackNonce: publicIdentifierSchema,
      opaquePartnerReference: publicIdentifierSchema
    })
    .strict(),
  z
    .object({
      status: z.literal('declined'),
      callbackNonce: publicIdentifierSchema
    })
    .strict(),
  z
    .object({
      status: z.literal('cancelled'),
      callbackNonce: publicIdentifierSchema
    })
    .strict(),
  z.object({ status: z.literal('unavailable') }).strict()
]);

const invalidInput = {
  ok: false,
  error: { family: 'invalid_input' }
} as const;

const stateMismatch = {
  ok: false,
  error: { family: 'state_mismatch' }
} as const;

type ClockRead =
  Readonly<{ ok: true; date: Date; timestamp: string }> | typeof invalidInput;

function readClock(clock: () => Date): ClockRead {
  try {
    const date = clock();
    if (
      typeof date !== 'object' ||
      date === null ||
      Reflect.getPrototypeOf(date) !== Date.prototype ||
      Reflect.ownKeys(date).length !== 0 ||
      !Number.isFinite(Date.prototype.getTime.call(date))
    ) {
      return invalidInput;
    }
    return {
      ok: true,
      date,
      timestamp: Date.prototype.toISOString.call(date)
    };
  } catch {
    return invalidInput;
  }
}

export async function runLocalSyntheticPartnerHandoff(
  input: RunLocalSyntheticPartnerHandoffInput
): Promise<DurablePartnerHandoffResult> {
  let handoff: PreparedPartnerHandoff;
  let outcome: LocalSyntheticPartnerOutcome;
  let rawStateToken: string;
  try {
    const parsedHandoff = preparedPartnerHandoffSchema.safeParse(input.handoff);
    const parsedOutcome = localSyntheticPartnerOutcomeSchema.safeParse(
      input.outcome
    );
    rawStateToken = input.rawStateToken;
    if (
      !parsedHandoff.success ||
      !parsedOutcome.success ||
      typeof rawStateToken !== 'string' ||
      rawStateToken.length === 0 ||
      rawStateToken.length > 4096
    ) {
      return invalidInput;
    }
    handoff = parsedHandoff.data;
    outcome = parsedOutcome.data;
  } catch {
    return invalidInput;
  }

  let stateTokenHash: string;
  try {
    stateTokenHash = createHash('sha256')
      .update(rawStateToken, 'utf8')
      .digest('hex');
  } catch {
    return invalidInput;
  }
  if (stateTokenHash !== handoff.stateTokenHash) return stateMismatch;

  const initialClock = readClock(input.clock);
  if (!initialClock.ok) return initialClock;

  const prepared = await applyDurablePartnerHandoffCommand({
    expectedHandoffId: handoff.handoffId,
    command: {
      kind: 'prepare_handoff',
      handoff,
      now: initialClock.timestamp
    },
    repository: input.repository
  });
  if (!prepared.ok) return prepared;

  if (outcome.status === 'unavailable') {
    return applyDurablePartnerHandoffCommand({
      expectedHandoffId: prepared.artifact.handoffId,
      command: {
        kind: 'mark_unavailable',
        handoffId: prepared.artifact.handoffId,
        tenantId: prepared.artifact.tenantId,
        unavailableAt: initialClock.timestamp
      },
      repository: input.repository
    });
  }

  const redirected = await applyDurablePartnerHandoffCommand({
    expectedHandoffId: prepared.artifact.handoffId,
    command: {
      kind: 'record_redirect',
      handoffId: prepared.artifact.handoffId,
      tenantId: prepared.artifact.tenantId,
      partnerOrigin: prepared.artifact.partnerOrigin,
      stateTokenHash: prepared.artifact.stateTokenHash,
      redirectedAt: initialClock.timestamp
    },
    repository: input.repository
  });
  if (!redirected.ok) return redirected;

  const callbackClock = readClock(input.clock);
  if (!callbackClock.ok) return callbackClock;

  const callbackIdentity = {
    handoffId: redirected.artifact.handoffId,
    tenantId: redirected.artifact.tenantId,
    partnerId: redirected.artifact.partnerId,
    offeringId: redirected.artifact.offeringId,
    opaqueSessionId: redirected.artifact.opaqueSessionId,
    partnerOrigin: redirected.artifact.partnerOrigin,
    stateTokenHash: redirected.artifact.stateTokenHash,
    callbackNonce: outcome.callbackNonce,
    issuedAt: callbackClock.timestamp,
    expiresAt: redirected.artifact.expiresAt
  };
  const callbackPayload = partnerCallbackPayloadSchema.safeParse(
    outcome.status === 'completed'
      ? {
          ...callbackIdentity,
          status: outcome.status,
          opaquePartnerReference: outcome.opaquePartnerReference
        }
      : { ...callbackIdentity, status: outcome.status }
  );
  if (!callbackPayload.success) return invalidInput;

  const hashedPayload = hashPartnerCallbackPayload(callbackPayload.data);
  if (!hashedPayload.ok) return hashedPayload;

  const signatureFields = {
    algorithm: 'Ed25519',
    payloadHash: hashedPayload.payloadHash,
    signerKeyId: redirected.artifact.callbackKeyId,
    issuedAt: callbackClock.timestamp,
    expiresAt: redirected.artifact.expiresAt
  } as const;
  const signatureMessage =
    createPartnerCallbackSignatureMessage(signatureFields);
  if (!signatureMessage.ok) return signatureMessage;

  let signature: string;
  try {
    signature = await input.signer.sign(signatureMessage.message);
  } catch {
    const unavailableClock = readClock(input.clock);
    if (!unavailableClock.ok) return unavailableClock;
    return applyDurablePartnerHandoffCommand({
      expectedHandoffId: redirected.artifact.handoffId,
      command: {
        kind: 'mark_unavailable',
        handoffId: redirected.artifact.handoffId,
        tenantId: redirected.artifact.tenantId,
        unavailableAt: unavailableClock.timestamp
      },
      repository: input.repository
    });
  }

  return applyDurablePartnerCallback({
    expectedHandoffId: redirected.artifact.handoffId,
    expectedTenantId: redirected.artifact.tenantId,
    expectedKey: input.trustedKey,
    payload: callbackPayload.data,
    envelope: { ...signatureFields, signature },
    now: callbackClock.date,
    repository: input.repository
  });
}
