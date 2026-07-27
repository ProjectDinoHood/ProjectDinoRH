import {
  publicManifestSchema,
  type PublicManifest
} from '@project-dino/contracts';
import type {
  ManifestAcceptanceCandidate,
  ManifestAcceptanceResult,
  ManifestKind
} from '@project-dino/database';
import {
  verifySignedManifest,
  type TrustedManifestKey,
  type VerifiedManifest
} from './manifest-verifier.js';

export interface ManifestAcceptancePort {
  accept(
    candidate: ManifestAcceptanceCandidate
  ): Promise<ManifestAcceptanceResult>;
  find(
    kind: ManifestKind,
    subjectId: string
  ): Promise<ManifestAcceptanceCandidate | null>;
}

export interface VerifyAndAcceptManifestInput {
  envelope: unknown;
  now: Date;
  payload: unknown;
  repository: ManifestAcceptancePort;
  trustedKeys: readonly TrustedManifestKey[];
}

export interface VerifyAndAcceptManifestResult {
  acceptance: ManifestAcceptanceResult;
  verified: VerifiedManifest;
}

function manifestIdentity(payload: PublicManifest): {
  kind: ManifestKind;
  subjectId: string;
} {
  if ('network' in payload) {
    return { kind: 'asset', subjectId: payload.assetId };
  }
  if ('policyId' in payload) {
    return { kind: 'policy', subjectId: payload.policyId };
  }
  return { kind: 'capability', subjectId: payload.publisherId };
}

export async function verifyAndAcceptManifest(
  input: VerifyAndAcceptManifestInput
): Promise<VerifyAndAcceptManifestResult> {
  const payload = publicManifestSchema.parse(input.payload);
  const identity = manifestIdentity(payload);
  const current = await input.repository.find(
    identity.kind,
    identity.subjectId
  );
  const verified = verifySignedManifest({
    envelope: input.envelope,
    lastAccepted: current
      ? { issuedAt: current.issuedAt, payloadHash: current.payloadHash }
      : undefined,
    now: input.now,
    payload,
    trustedKeys: input.trustedKeys
  });
  const acceptance = await input.repository.accept({
    kind: identity.kind,
    subjectId: identity.subjectId,
    manifestId: verified.payload.manifestId,
    publisherId: verified.payload.publisherId,
    issuedAt: verified.envelope.issuedAt,
    expiresAt: verified.envelope.expiresAt,
    payloadHash: verified.payloadHash,
    algorithm: verified.envelope.algorithm,
    signerKeyId: verified.signerKeyId,
    signature: verified.envelope.signature,
    payload: verified.payload
  });

  return { acceptance, verified };
}
