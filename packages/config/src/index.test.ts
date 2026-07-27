import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readGateAReleaseConfig, readServerConfig } from './index.js';

const publicKey = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=',
  '-----END PUBLIC KEY-----'
].join('\n');
const releasePublicKey = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  '-----END PUBLIC KEY-----'
].join('\n');

function productionReadEnvironment(
  changes: Record<string, string | undefined> = {}
) {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://project-dino@database.internal/project_dino',
    OBSERVATION_FINALITY_CONFIRMATIONS: '12',
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKey,
    OBSERVATION_POLL_INTERVAL_MS: '30000',
    OBSERVATION_PRIMARY_RPC_OPERATOR: 'operator:rpc-primary',
    OBSERVATION_PRIMARY_RPC_ORIGIN: 'https://rpc-primary.example.test',
    OBSERVATION_RPC_TIMEOUT_MS: '5000',
    OBSERVATION_SECONDARY_RPC_OPERATOR: 'operator:rpc-secondary',
    OBSERVATION_SECONDARY_RPC_ORIGIN: 'https://rpc-secondary.example.test',
    ...changes
  };
}

describe('release configuration', () => {
  it('keeps all capabilities disabled by default', () => {
    const config = readServerConfig({ NODE_ENV: 'test' });

    for (const flag of [
      'OBSERVE_MAINNET_ENABLED',
      'PARTNER_PASSPORT_ENABLED',
      'ISSUER_STUDIO_ENABLED',
      'RESTRICTED_ASSET_DEPLOYMENT_ENABLED',
      'PARTNER_HANDOFF_ENABLED',
      'INLINE_PERMIT_DVP_ENABLED',
      'AUTHORIZED_TRANSFERS_ENABLED',
      'RECORDKEEPER_SYNC_ENABLED',
      'PUBLIC_VERIFICATION_ENABLED',
      'VERIFIER_STAKING_ENABLED',
      'VERIFIER_REWARDS_ENABLED',
      'DINO_TOKEN_INTEGRATION_ENABLED',
      'ROBINHOOD_APP_INTEGRATION_ENABLED',
      'PUBLIC_PERMANENT_STORAGE_ENABLED'
    ] as const) {
      expect(config[flag]).toBe(false);
    }
  });

  it('rejects attempts to enable a gated capability', () => {
    expect(() =>
      readServerConfig({
        NODE_ENV: 'production',
        PARTNER_HANDOFF_ENABLED: 'true'
      })
    ).toThrow();
  });

  it('uses restrictive operations-security defaults', () => {
    const config = readServerConfig({ NODE_ENV: 'test' });
    expect(config.OPERATIONS_SECURITY).toMatchObject({
      notificationsEnabled: false,
      rateLimit: { maxAttempts: 10, windowSeconds: 60 }
    });
  });

  it('accepts only PostgreSQL server database URLs', () => {
    expect(
      readServerConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'postgresql://project-dino@127.0.0.1/project_dino'
      }).DATABASE_URL
    ).toBe('postgresql://project-dino@127.0.0.1/project_dino');
    expect(() =>
      readServerConfig({
        NODE_ENV: 'test',
        DATABASE_URL: 'https://database.example.test'
      })
    ).toThrow('DATABASE_URL must use PostgreSQL');
  });

  it('requires a complete production read boundary in production', () => {
    expect(() => readServerConfig({ NODE_ENV: 'production' })).toThrow(
      'Production read configuration is invalid.'
    );

    const config = readServerConfig(productionReadEnvironment());

    expect(config.PRODUCTION_READ).toEqual({
      databaseUrl: 'postgresql://project-dino@database.internal/project_dino',
      finalityConfirmations: 12,
      manifestPublicKeyPem: publicKey,
      pollIntervalMs: 30_000,
      primary: {
        operatorId: 'operator:rpc-primary',
        origin: 'https://rpc-primary.example.test'
      },
      rpcTimeoutMs: 5_000,
      secondary: {
        operatorId: 'operator:rpc-secondary',
        origin: 'https://rpc-secondary.example.test'
      }
    });
    expect(config.OBSERVE_MAINNET_ENABLED).toBe(false);
  });

  it.each([
    [
      'duplicate origins',
      {
        OBSERVATION_SECONDARY_RPC_ORIGIN: 'https://rpc-primary.example.test'
      }
    ],
    [
      'same operator',
      { OBSERVATION_SECONDARY_RPC_OPERATOR: 'OPERATOR:RPC-PRIMARY' }
    ],
    [
      'DNS trailing-dot origin alias',
      {
        OBSERVATION_SECONDARY_RPC_ORIGIN: 'https://rpc-primary.example.test.'
      }
    ],
    [
      'insecure origin',
      { OBSERVATION_PRIMARY_RPC_ORIGIN: 'http://rpc-primary.example.test' }
    ],
    [
      'credential-bearing origin',
      {
        OBSERVATION_PRIMARY_RPC_ORIGIN:
          'https://user:private@rpc-primary.example.test'
      }
    ],
    [
      'origin path',
      {
        OBSERVATION_PRIMARY_RPC_ORIGIN:
          'https://rpc-primary.example.test/private-key'
      }
    ],
    [
      'origin query',
      {
        OBSERVATION_PRIMARY_RPC_ORIGIN:
          'https://rpc-primary.example.test?token=private'
      }
    ],
    ['zero confirmations', { OBSERVATION_FINALITY_CONFIRMATIONS: '0' }],
    ['excessive confirmations', { OBSERVATION_FINALITY_CONFIRMATIONS: '1001' }],
    ['short poll interval', { OBSERVATION_POLL_INTERVAL_MS: '999' }],
    ['long poll interval', { OBSERVATION_POLL_INTERVAL_MS: '300001' }],
    ['short RPC timeout', { OBSERVATION_RPC_TIMEOUT_MS: '249' }],
    ['long RPC timeout', { OBSERVATION_RPC_TIMEOUT_MS: '30001' }],
    [
      'malformed public key',
      { OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: 'private' }
    ],
    [
      'invalid SPKI public key',
      {
        OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: [
          '-----BEGIN PUBLIC KEY-----',
          'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
          '-----END PUBLIC KEY-----'
        ].join('\n')
      }
    ],
    [
      'non-Ed25519 public key',
      {
        OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: generateKeyPairSync('rsa', {
          modulusLength: 2048
        })
          .publicKey.export({ format: 'pem', type: 'spki' })
          .toString()
      }
    ],
    ['unknown observation field', { OBSERVATION_PRIMARY_RPC_ORIGN: 'typo' }]
  ])('rejects %s', (_name, changes) => {
    expect(() => readServerConfig(productionReadEnvironment(changes))).toThrow(
      'Production read configuration is invalid.'
    );
  });

  it('rejects secret-bearing observation variables without disclosing values', () => {
    const privateValue = 'provider-private-value';
    let error: unknown;

    try {
      readServerConfig(
        productionReadEnvironment({
          OBSERVATION_PRIMARY_RPC_API_KEY: privateValue
        })
      );
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Production read configuration is invalid.'
    );
    expect(JSON.stringify(error)).not.toContain(privateValue);
  });

  it('does not require live dependencies outside production', () => {
    expect(readServerConfig({ NODE_ENV: 'test' }).PRODUCTION_READ).toBeNull();
  });

  it('reads only a strict worker release trust boundary in production', () => {
    const config = readGateAReleaseConfig({
      NODE_ENV: 'production',
      GATE_A_RELEASE_ASSET_ID: 'asset:gate-a:approved',
      GATE_A_RELEASE_EVIDENCE_IDS:
        '["evidence:a-04:approved","evidence:a-05:approved"]',
      GATE_A_RELEASE_KEY_VALID_FROM: '2026-07-19T00:00:00.000Z',
      GATE_A_RELEASE_KEY_VALID_UNTIL: '2026-07-21T00:00:00.000Z',
      GATE_A_RELEASE_MANIFEST_PATH: '/run/project-dino/gate-a-release.json',
      GATE_A_RELEASE_PUBLIC_KEY_PEM: releasePublicKey,
      GATE_A_RELEASE_REVOKED_IDS: '["release:gate-a:revoked"]',
      GATE_A_RELEASE_SIGNER_KEY_ID: 'key:gate-a:owner:1',
      OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKey
    });

    expect(config).toEqual({
      assetId: 'asset:gate-a:approved',
      evidenceIds: ['evidence:a-04:approved', 'evidence:a-05:approved'],
      manifestPath: '/run/project-dino/gate-a-release.json',
      revokedReleaseIds: ['release:gate-a:revoked'],
      trustedKeys: [
        {
          algorithm: 'Ed25519',
          keyId: 'key:gate-a:owner:1',
          publicKeyPem: releasePublicKey,
          validFrom: '2026-07-19T00:00:00.000Z',
          validUntil: '2026-07-21T00:00:00.000Z'
        }
      ]
    });
    expect(Object.isFrozen(config)).toBe(true);
    expect(readGateAReleaseConfig({ NODE_ENV: 'test' })).toBeNull();
  });

  it.each([
    ['missing fields', { GATE_A_RELEASE_ASSET_ID: undefined }],
    [
      'relative path',
      {
        GATE_A_RELEASE_MANIFEST_PATH: 'relative/release.json'
      }
    ],
    [
      'unsorted evidence',
      {
        GATE_A_RELEASE_EVIDENCE_IDS:
          '["evidence:a-05:approved","evidence:a-04:approved"]'
      }
    ],
    ['private key field', { GATE_A_RELEASE_PRIVATE_KEY: 'private-value' }],
    [
      'observation trust key reuse',
      { GATE_A_RELEASE_PUBLIC_KEY_PEM: publicKey }
    ]
  ])('rejects %s in worker release configuration', (_name, changes) => {
    const valid = {
      NODE_ENV: 'production',
      GATE_A_RELEASE_ASSET_ID: 'asset:gate-a:approved',
      GATE_A_RELEASE_EVIDENCE_IDS:
        '["evidence:a-04:approved","evidence:a-05:approved"]',
      GATE_A_RELEASE_KEY_VALID_FROM: '2026-07-19T00:00:00.000Z',
      GATE_A_RELEASE_KEY_VALID_UNTIL: '2026-07-21T00:00:00.000Z',
      GATE_A_RELEASE_MANIFEST_PATH: '/run/project-dino/gate-a-release.json',
      GATE_A_RELEASE_PUBLIC_KEY_PEM: releasePublicKey,
      GATE_A_RELEASE_REVOKED_IDS: '[]',
      GATE_A_RELEASE_SIGNER_KEY_ID: 'key:gate-a:owner:1',
      OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKey
    };

    expect(() => readGateAReleaseConfig({ ...valid, ...changes })).toThrow(
      'Gate A release configuration is invalid.'
    );
  });
});
