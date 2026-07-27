import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  canonicalizeManifest,
  createManifestSignatureMessage,
  hashManifestPayload,
  verifySignedManifest
} from './manifest-verifier.js';

const manifest = {
  manifestId: 'manifest:synthetic-asset:1',
  schemaVersion: '1.0.0',
  issuedAt: '2026-07-13T00:00:00.000Z',
  expiresAt: '2026-08-13T00:00:00.000Z',
  publisherId: 'publisher:synthetic',
  approvalReferenceIds: ['approval:synthetic-publication'],
  assetId: 'synthetic-asset',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  network: {
    name: 'Robinhood Chain',
    chainId: 4663,
    gasAsset: 'ETH'
  },
  contractAddress: '0x0000000000000000000000000000000000000001',
  codeHash: 'a'.repeat(64),
  facts: [
    {
      category: 'supply',
      label: 'Supply',
      value: '1000',
      source: 'observed_onchain',
      observedAt: '2026-07-13T00:00:00.000Z',
      reference: 'https://explorer.example/address/0x1'
    }
  ],
  documentVersionIds: ['document:synthetic:1']
};

const now = new Date('2026-07-20T00:00:00.000Z');
const keyPair = generateKeyPairSync('ed25519');
const publicKeyPem = keyPair.publicKey
  .export({ format: 'pem', type: 'spki' })
  .toString();

const trustedKey = {
  keyId: 'key:synthetic-release',
  algorithm: 'Ed25519',
  publicKeyPem,
  publisherIds: ['publisher:synthetic'],
  validFrom: '2026-07-01T00:00:00.000Z',
  validUntil: '2026-09-01T00:00:00.000Z'
};

function signManifest(payload: unknown = manifest) {
  const envelopeWithoutSignature = {
    algorithm: 'Ed25519',
    payloadHash: hashManifestPayload(payload),
    signerKeyId: trustedKey.keyId,
    issuedAt: manifest.issuedAt,
    expiresAt: manifest.expiresAt
  } as const;
  const signature = sign(
    null,
    createManifestSignatureMessage(envelopeWithoutSignature),
    keyPair.privateKey
  ).toString('base64');

  return { ...envelopeWithoutSignature, signature };
}

describe('manifest verification', () => {
  it('verifies a current manifest from an injected publisher key', () => {
    const envelope = signManifest();

    const verified = verifySignedManifest({
      payload: manifest,
      envelope,
      trustedKeys: [trustedKey],
      now
    });

    expect(verified.payload).toEqual(manifest);
    expect(verified.payloadHash).toBe(envelope.payloadHash);
    expect(verified.signerKeyId).toBe(trustedKey.keyId);
  });

  it('canonicalizes object keys without changing array order', () => {
    const { network, symbol, ...remainingFields } = manifest;
    const reordered = {
      symbol,
      network: {
        gasAsset: network.gasAsset,
        chainId: network.chainId,
        name: network.name
      },
      ...remainingFields
    };

    expect(canonicalizeManifest(reordered)).toBe(
      canonicalizeManifest(manifest)
    );
    expect(hashManifestPayload(reordered)).toBe(hashManifestPayload(manifest));
  });

  it('rejects payload and envelope tampering', () => {
    const envelope = signManifest();

    expect(() =>
      verifySignedManifest({
        payload: { ...manifest, name: 'Changed Asset' },
        envelope,
        trustedKeys: [trustedKey],
        now
      })
    ).toThrow('Manifest payload hash does not match.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope: { ...envelope, expiresAt: '2026-08-12T00:00:00.000Z' },
        trustedKeys: [trustedKey],
        now
      })
    ).toThrow('Manifest and envelope windows do not match.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope: {
          ...envelope,
          signature: Buffer.alloc(64).toString('base64')
        },
        trustedKeys: [trustedKey],
        now
      })
    ).toThrow('Manifest signature is invalid.');
  });

  it('rejects untrusted, duplicate, and wrong-publisher keys', () => {
    const envelope = signManifest();

    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope: { ...envelope, signerKeyId: 'key:unknown' },
        trustedKeys: [trustedKey],
        now
      })
    ).toThrow('Manifest signer key is not trusted.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [trustedKey, trustedKey],
        now
      })
    ).toThrow('Manifest signer key is duplicated.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [{ ...trustedKey, publisherIds: ['publisher:different'] }],
        now
      })
    ).toThrow('Manifest signer is not authorized for this publisher.');
  });

  it('rejects keys outside their validity or revoked by the current time', () => {
    const envelope = signManifest();

    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [{ ...trustedKey, validFrom: '2026-07-14T00:00:00.000Z' }],
        now
      })
    ).toThrow('Manifest predates signer key validity.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [
          { ...trustedKey, validUntil: '2026-07-19T00:00:00.000Z' }
        ],
        now
      })
    ).toThrow('Manifest signer key is expired.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [{ ...trustedKey, revokedAt: '2026-07-18T00:00:00.000Z' }],
        now
      })
    ).toThrow('Manifest signer key is revoked.');
  });

  it('rejects older releases and same-time substitutions', () => {
    const envelope = signManifest();

    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [trustedKey],
        now,
        lastAccepted: {
          issuedAt: '2026-07-14T00:00:00.000Z',
          payloadHash: 'd'.repeat(64)
        }
      })
    ).toThrow('Manifest release would roll back accepted state.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [trustedKey],
        now,
        lastAccepted: {
          issuedAt: manifest.issuedAt,
          payloadHash: 'd'.repeat(64)
        }
      })
    ).toThrow('Manifest release conflicts at the accepted timestamp.');
    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope,
        trustedKeys: [trustedKey],
        now,
        lastAccepted: {
          issuedAt: manifest.issuedAt,
          payloadHash: envelope.payloadHash
        }
      })
    ).not.toThrow();
  });

  it('rejects a public key with a different cryptographic type', () => {
    const rsaKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
      .publicKey.export({ format: 'pem', type: 'spki' })
      .toString();

    expect(() =>
      verifySignedManifest({
        payload: manifest,
        envelope: signManifest(),
        trustedKeys: [{ ...trustedKey, publicKeyPem: rsaKey }],
        now
      })
    ).toThrow('Manifest signer key type is invalid.');
  });
});
