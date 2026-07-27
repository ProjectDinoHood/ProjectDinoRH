import {
  manifestAcceptanceCandidateSchema,
  type ManifestAcceptanceCandidate
} from '@project-dino/database';
import { describe, expect, it, vi } from 'vitest';
import type { JsonRpcObservedLog } from './json-rpc-provider.js';
import {
  buildObservationRegistry,
  type ObservationDecoderDefinition
} from './observation-registry.js';

const hash = (value: string) => `0x${value.repeat(64)}`;
const signature = Buffer.alloc(64, 1).toString('base64');
const now = new Date('2026-07-14T00:00:00.000Z');

function acceptedAsset(
  suffix = '1',
  overrides: Record<string, unknown> = {}
): ManifestAcceptanceCandidate {
  const payload = {
    manifestId: `manifest:synthetic-asset:${suffix}`,
    schemaVersion: '1.0.0',
    issuedAt: '2026-07-13T00:00:00.000Z',
    expiresAt: '2026-08-13T00:00:00.000Z',
    publisherId: 'publisher:synthetic',
    approvalReferenceIds: ['approval:synthetic-publication'],
    assetId: `asset:synthetic:${suffix}`,
    name: `Synthetic Asset ${suffix}`,
    symbol: `SYN${suffix}`,
    network: {
      name: 'Robinhood Chain',
      chainId: 4663,
      gasAsset: 'ETH'
    },
    contractAddress: `0x${suffix.repeat(40)}`,
    codeHash: suffix.repeat(64),
    facts: [
      {
        category: 'supply',
        label: 'Supply',
        value: '1000',
        source: 'observed_onchain',
        observedAt: '2026-07-13T00:00:00.000Z',
        reference: 'https://explorer.example/address/synthetic'
      }
    ],
    documentVersionIds: ['document:synthetic:1'],
    ...overrides
  };
  return manifestAcceptanceCandidateSchema.parse({
    kind: 'asset',
    subjectId: payload.assetId,
    manifestId: payload.manifestId,
    publisherId: payload.publisherId,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    payloadHash: 'a'.repeat(64),
    algorithm: 'Ed25519',
    signerKeyId: 'key:synthetic-release',
    signature,
    payload
  });
}

function rawLog(address = `0x${'1'.repeat(40)}`): JsonRpcObservedLog {
  return {
    address,
    blockNumber: 100n,
    blockHash: hash('a'),
    transactionHash: hash('b'),
    logIndex: 0,
    topics: [hash('c')],
    data: '0x'
  };
}

function decoder(
  decode: ObservationDecoderDefinition['decode'] = (log) =>
    Promise.resolve({
      id: 'event:synthetic:1',
      assetId: 'asset:synthetic:1',
      eventName: 'Transfer',
      observedAt: '2026-07-14T00:00:00.000Z',
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      blockHash: log.blockHash,
      logIndex: log.logIndex
    })
): ObservationDecoderDefinition {
  return {
    codeHash: '1'.repeat(64),
    decode,
    decoderId: 'decoder:synthetic:1',
    events: [{ eventName: 'Transfer', topic: hash('c') }],
    manifestId: 'manifest:synthetic-asset:1'
  };
}

describe('observation registry', () => {
  it('builds deterministic targets and decodes a bound event', async () => {
    const decode = vi.fn(decoder().decode);
    const definition = decoder(decode);
    const registry = buildObservationRegistry({
      acceptedManifests: [acceptedAsset()],
      decoders: [definition],
      networkId: 'network:synthetic',
      now
    });
    definition.decode = vi.fn(() => Promise.resolve(null));

    expect(registry).toMatchObject({
      addresses: [`0x${'1'.repeat(40)}`],
      chainId: 4663,
      networkId: 'network:synthetic',
      targets: [
        {
          assetId: 'asset:synthetic:1',
          codeHash: '1'.repeat(64),
          manifestId: 'manifest:synthetic-asset:1',
          supportedEvents: [{ eventName: 'Transfer', topic: hash('c') }]
        }
      ]
    });
    await expect(registry.decode(rawLog())).resolves.toMatchObject({
      assetId: 'asset:synthetic:1',
      eventName: 'Transfer'
    });
    expect(decode).toHaveBeenCalledOnce();
    expect(Object.isFrozen(registry.targets)).toBe(true);
  });

  it('sorts normalized addresses independently of manifest order', () => {
    const second = acceptedAsset('2');
    const registry = buildObservationRegistry({
      acceptedManifests: [second, acceptedAsset()],
      decoders: [
        {
          ...decoder(),
          codeHash: '2'.repeat(64),
          decoderId: 'decoder:synthetic:2',
          manifestId: 'manifest:synthetic-asset:2'
        },
        decoder()
      ],
      networkId: 'network:synthetic',
      now
    });

    expect(registry.targets.map(({ assetId }) => assetId)).toEqual([
      'asset:synthetic:1',
      'asset:synthetic:2'
    ]);
  });

  it('ignores unsupported topics without invoking the decoder', async () => {
    const decode = vi.fn(decoder().decode);
    const registry = buildObservationRegistry({
      acceptedManifests: [acceptedAsset()],
      decoders: [decoder(decode)],
      networkId: 'network:synthetic',
      now
    });
    const log = rawLog();
    log.topics = [hash('d')];

    await expect(registry.decode(log)).resolves.toBeNull();
    expect(decode).not.toHaveBeenCalled();
  });

  it('rejects logs from unregistered contracts', async () => {
    const registry = buildObservationRegistry({
      acceptedManifests: [acceptedAsset()],
      decoders: [decoder()],
      networkId: 'network:synthetic',
      now
    });

    await expect(
      registry.decode(rawLog(`0x${'f'.repeat(40)}`))
    ).rejects.toThrow('Observation log address is not registered.');
  });

  it('rejects expired and duplicate manifest targets', () => {
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [
          acceptedAsset('1', { expiresAt: '2026-07-13T12:00:00.000Z' })
        ],
        decoders: [decoder()],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Manifest is expired.');
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [acceptedAsset(), acceptedAsset()],
        decoders: [decoder(), decoder()],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Observation registry manifests must be unique.');
  });

  it('requires a complete exact decoder catalog', () => {
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [acceptedAsset()],
        decoders: [],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Observation registry requires one decoder per manifest.');
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [acceptedAsset()],
        decoders: [
          { ...decoder(), manifestId: 'manifest:synthetic-asset:other' }
        ],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Observation decoder manifest is not registered.');
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [acceptedAsset()],
        decoders: [{ ...decoder(), codeHash: 'f'.repeat(64) }],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Observation decoder code hash does not match manifest.');
  });

  it('rejects ambiguous event catalogs', () => {
    expect(() =>
      buildObservationRegistry({
        acceptedManifests: [acceptedAsset()],
        decoders: [
          {
            ...decoder(),
            events: [
              { eventName: 'Transfer', topic: hash('c') },
              { eventName: 'Transfer', topic: hash('d') }
            ]
          }
        ],
        networkId: 'network:synthetic',
        now
      })
    ).toThrow('Observation decoder events must be unique.');
  });

  it('rejects omitted or changed decoder identity', async () => {
    for (const invalidOutput of [
      null,
      {
        id: 'event:synthetic:1',
        assetId: 'asset:other',
        eventName: 'Transfer',
        observedAt: '2026-07-14T00:00:00.000Z',
        transactionHash: hash('b'),
        blockNumber: 100n,
        blockHash: hash('a'),
        logIndex: 0
      },
      {
        id: 'event:synthetic:1',
        assetId: 'asset:synthetic:1',
        eventName: 'Approval',
        observedAt: '2026-07-14T00:00:00.000Z',
        transactionHash: hash('b'),
        blockNumber: 100n,
        blockHash: hash('a'),
        logIndex: 0
      }
    ]) {
      const registry = buildObservationRegistry({
        acceptedManifests: [acceptedAsset()],
        decoders: [decoder(() => Promise.resolve(invalidOutput))],
        networkId: 'network:synthetic',
        now
      });
      await expect(registry.decode(rawLog())).rejects.toThrow(
        invalidOutput === null
          ? 'Observation decoder omitted a supported event.'
          : 'Observation decoder output is not registry-bound.'
      );
    }
  });
});
