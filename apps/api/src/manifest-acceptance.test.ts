import { generateKeyPairSync, sign } from 'node:crypto';
import type {
  ManifestAcceptanceCandidate,
  ManifestAcceptanceResult,
  ManifestKind
} from '@project-dino/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  verifyAndAcceptManifest,
  type ManifestAcceptancePort
} from './manifest-acceptance.js';
import {
  createManifestSignatureMessage,
  hashManifestPayload,
  type TrustedManifestKey
} from './manifest-verifier.js';

const payload = {
  manifestId: 'manifest:synthetic-asset:1',
  schemaVersion: '1.0.0',
  issuedAt: '2026-07-14T00:00:00.000Z',
  expiresAt: '2026-08-14T00:00:00.000Z',
  publisherId: 'publisher:synthetic',
  approvalReferenceIds: ['approval:synthetic'],
  assetId: 'asset:synthetic',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  network: {
    name: 'Robinhood Chain' as const,
    chainId: 4663 as const,
    gasAsset: 'ETH' as const
  },
  contractAddress: `0x${'1'.repeat(40)}`,
  codeHash: 'a'.repeat(64),
  facts: [
    {
      category: 'supply' as const,
      label: 'Supply',
      value: '1000',
      source: 'observed_onchain' as const,
      observedAt: '2026-07-14T00:00:00.000Z',
      reference: null
    }
  ],
  documentVersionIds: ['document:synthetic:1']
};

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const trustedKey: TrustedManifestKey = {
  keyId: 'key:synthetic',
  algorithm: 'Ed25519',
  publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  publisherIds: [payload.publisherId],
  validFrom: '2026-07-01T00:00:00.000Z',
  validUntil: '2026-09-01T00:00:00.000Z'
};

function signedEnvelope(manifest: typeof payload = payload) {
  const fields = {
    algorithm: 'Ed25519' as const,
    payloadHash: hashManifestPayload(manifest),
    signerKeyId: trustedKey.keyId,
    issuedAt: manifest.issuedAt,
    expiresAt: manifest.expiresAt
  };
  return {
    ...fields,
    signature: sign(
      null,
      createManifestSignatureMessage(fields),
      privateKey
    ).toString('base64')
  };
}

describe('manifest verification and acceptance', () => {
  let accepted: ManifestAcceptanceCandidate[];
  let current: ManifestAcceptanceCandidate | null;
  let repository: ManifestAcceptancePort;

  beforeEach(() => {
    accepted = [];
    current = null;
    repository = {
      find: vi.fn((kind: ManifestKind, subjectId: string) =>
        Promise.resolve(
          current?.kind === kind && current.subjectId === subjectId
            ? current
            : null
        )
      ),
      accept: vi.fn((candidate: ManifestAcceptanceCandidate) => {
        accepted.push(candidate);
        current = candidate;
        return Promise.resolve({
          record: candidate,
          status: 'accepted'
        } satisfies ManifestAcceptanceResult);
      })
    };
  });

  it('verifies a manifest before mapping it to durable acceptance', async () => {
    const result = await verifyAndAcceptManifest({
      envelope: signedEnvelope(),
      now: new Date('2026-07-20T00:00:00.000Z'),
      payload,
      repository,
      trustedKeys: [trustedKey]
    });

    expect(result.acceptance.status).toBe('accepted');
    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toMatchObject({
      kind: 'asset',
      subjectId: payload.assetId,
      manifestId: payload.manifestId,
      publisherId: payload.publisherId,
      payloadHash: hashManifestPayload(payload),
      signerKeyId: trustedKey.keyId,
      payload
    });
  });

  it('does not write a manifest when signature verification fails', async () => {
    await expect(
      verifyAndAcceptManifest({
        envelope: {
          ...signedEnvelope(),
          signature: Buffer.alloc(64).toString('base64')
        },
        now: new Date('2026-07-20T00:00:00.000Z'),
        payload,
        repository,
        trustedKeys: [trustedKey]
      })
    ).rejects.toThrow('Manifest signature is invalid.');
    expect(accepted).toHaveLength(0);
  });

  it('uses persisted state to reject rollback before a write', async () => {
    const newerPayload = {
      ...payload,
      manifestId: 'manifest:synthetic-asset:2',
      issuedAt: '2026-07-15T00:00:00.000Z'
    };
    const newerEnvelope = signedEnvelope(newerPayload);
    current = {
      kind: 'asset',
      subjectId: payload.assetId,
      manifestId: newerPayload.manifestId,
      publisherId: payload.publisherId,
      issuedAt: newerPayload.issuedAt,
      expiresAt: newerPayload.expiresAt,
      payloadHash: newerEnvelope.payloadHash,
      algorithm: newerEnvelope.algorithm,
      signerKeyId: newerEnvelope.signerKeyId,
      signature: newerEnvelope.signature,
      payload: newerPayload
    };

    await expect(
      verifyAndAcceptManifest({
        envelope: signedEnvelope(),
        now: new Date('2026-07-20T00:00:00.000Z'),
        payload,
        repository,
        trustedKeys: [trustedKey]
      })
    ).rejects.toThrow('Manifest release would roll back accepted state.');
    expect(accepted).toHaveLength(0);
  });
});
