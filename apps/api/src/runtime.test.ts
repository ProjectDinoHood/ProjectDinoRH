import { readServerConfig, type ServerConfig } from '@project-dino/config';
import { describe, expect, it, vi } from 'vitest';
import {
  createApiRuntime,
  type PublicAlertConnection,
  type PublicDocumentConnection,
  type PublicHistoryConnection,
  type PublicReceiptConnection,
  type PublicStateConnection
} from './runtime.js';
import { createUniswapLiveRuntime } from './uniswap-live-runtime.js';

const publicKey = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqo=',
  '-----END PUBLIC KEY-----'
].join('\n');

function configuredServer(): ServerConfig {
  return readServerConfig({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://project-dino@database.internal/project_dino',
    OBSERVATION_FINALITY_CONFIRMATIONS: '12',
    OBSERVATION_MANIFEST_PUBLIC_KEY_PEM: publicKey,
    OBSERVATION_POLL_INTERVAL_MS: '30000',
    OBSERVATION_PRIMARY_RPC_OPERATOR: 'operator:rpc-primary',
    OBSERVATION_PRIMARY_RPC_ORIGIN: 'https://rpc-primary.example.test',
    OBSERVATION_RPC_TIMEOUT_MS: '5000',
    OBSERVATION_SECONDARY_RPC_OPERATOR: 'operator:rpc-secondary',
    OBSERVATION_SECONDARY_RPC_ORIGIN: 'https://rpc-secondary.example.test'
  });
}

function authorizedServer(): ServerConfig {
  return {
    ...configuredServer(),
    OBSERVE_MAINNET_ENABLED: true
  } as unknown as ServerConfig;
}

describe('API runtime composition', () => {
  it('keeps acknowledgement unavailable without trusted runtime dependencies', async () => {
    const config = readServerConfig({ NODE_ENV: 'test' });
    const app = createApiRuntime(config, { logger: false });

    const response = await app.inject({
      method: 'POST',
      url: '/ops/alerts/alert:code:synthetic/acknowledgements',
      payload: {
        requestId: '018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
        expectedVersion: 0,
        reasonFamily: 'investigation_started'
      }
    });
    const economicResponse = await app.inject({
      method: 'POST',
      url: '/economic/quotes',
      payload: {}
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(response.headers['content-security-policy']).toBe(
      config.OPERATIONS_SECURITY.csp
    );
    expect(response.headers['cache-control']).toBe('no-store');
    expect(economicResponse.statusCode).toBe(404);
    await app.close();
  });

  it('does not connect while production observation is disabled', async () => {
    const connect = vi.fn<(databaseUrl: string) => PublicDocumentConnection>();
    const connectAlerts =
      vi.fn<(databaseUrl: string) => PublicAlertConnection>();
    const connectReceipts =
      vi.fn<(databaseUrl: string) => PublicReceiptConnection>();
    const connectPublicState =
      vi.fn<(databaseUrl: string) => PublicStateConnection>();
    const connectPublicHistory =
      vi.fn<(databaseUrl: string) => PublicHistoryConnection>();
    const app = createApiRuntime(configuredServer(), {
      connectAlerts,
      connectPublicDocuments: connect,
      connectPublicHistory,
      connectPublicState,
      connectReceipts,
      logger: false
    });

    await app.close();
    expect(connect).not.toHaveBeenCalled();
    expect(connectAlerts).not.toHaveBeenCalled();
    expect(connectReceipts).not.toHaveBeenCalled();
    expect(connectPublicState).not.toHaveBeenCalled();
    expect(connectPublicHistory).not.toHaveBeenCalled();
  });

  it('rejects an untrusted economic entry runtime in production', () => {
    expect(() =>
      createApiRuntime(configuredServer(), {
        economic: { state: 'entry_and_exit' } as never,
        logger: false
      })
    ).toThrow('API runtime initialization failed.');
  });

  it('accepts the factory-built Uniswap entry runtime in production', async () => {
    const economic = createUniswapLiveRuntime(
      {
        appOrigin: 'https://app.example.test',
        finalityConfirmations: 12,
        nodeEnvironment: 'production',
        providers: [
          {
            operatorId: 'operator:alchemy',
            origin: 'https://rpc.example.test'
          }
        ],
        rpcTimeoutMs: 5000
      },
      {
        transport: () => Promise.reject(new Error('not used'))
      }
    );
    const app = createApiRuntime(configuredServer(), {
      economic,
      logger: false
    });

    await app.close();
  });

  it('accepts an explicitly approved Track B production runtime on the legacy development server', async () => {
    const economic = createUniswapLiveRuntime(
      {
        appOrigin: 'https://app.example.test',
        finalityConfirmations: 12,
        nodeEnvironment: 'production',
        providers: [
          {
            operatorId: 'operator:alchemy',
            origin: 'https://rpc.example.test'
          }
        ],
        rpcTimeoutMs: 5000
      },
      {
        transport: () => Promise.reject(new Error('not used'))
      }
    );
    const app = createApiRuntime(
      readServerConfig({ NODE_ENV: 'development' }),
      {
        economic,
        logger: false
      }
    );

    await app.close();
  });

  it('connects server-side reads and closes them with the app', async () => {
    const closeDocuments = vi.fn(() => Promise.resolve());
    const documentConnection: PublicDocumentConnection = {
      close: closeDocuments,
      repository: { listForAsset: () => Promise.resolve([]) }
    };
    const closeAlerts = vi.fn(() => Promise.resolve());
    const alertConnection: PublicAlertConnection = {
      close: closeAlerts,
      repository: { listOpen: () => Promise.resolve([]) }
    };
    const connectDocuments = vi.fn(() => documentConnection);
    const closeHistory = vi.fn(() => Promise.resolve());
    const historyConnection: PublicHistoryConnection = {
      close: closeHistory,
      repository: { listForAsset: () => Promise.resolve([]) }
    };
    const connectHistory = vi.fn(() => historyConnection);
    const connectAlerts = vi.fn(() => alertConnection);
    const closeReceipts = vi.fn(() => Promise.resolve());
    const receiptConnection: PublicReceiptConnection = {
      close: closeReceipts,
      repository: { getReceipt: () => Promise.resolve(null) }
    };
    const connectReceipts = vi.fn(() => receiptConnection);
    const closePublicState = vi.fn(() => Promise.resolve());
    const publicStateConnection: PublicStateConnection = {
      close: closePublicState,
      repository: {
        findAsset: () => Promise.resolve(null),
        getNetworkStatus: () =>
          Promise.resolve({
            networkName: null,
            chainId: null,
            status: 'unavailable',
            latestObservedBlock: null,
            providerAgreement: 'unknown',
            accessEnabled: false,
            checkedAt: '2026-07-15T00:00:00.000Z'
          }),
        listAssets: () =>
          Promise.resolve({
            data: [],
            asOf: '2026-07-15T00:00:00.000Z',
            qualified: false
          })
      }
    };
    const connectPublicState = vi.fn(() => publicStateConnection);
    const databaseUrl =
      'postgresql://project-dino@database.internal/project_dino';
    const app = createApiRuntime(authorizedServer(), {
      connectAlerts,
      connectPublicDocuments: connectDocuments,
      connectPublicHistory: connectHistory,
      connectPublicState,
      connectReceipts,
      logger: false
    });

    expect(connectDocuments).toHaveBeenCalledWith(databaseUrl);
    expect(connectAlerts).toHaveBeenCalledWith(databaseUrl);
    expect(connectReceipts).toHaveBeenCalledWith(databaseUrl);
    expect(connectPublicState).toHaveBeenCalledWith(databaseUrl);
    expect(connectHistory).toHaveBeenCalledWith(databaseUrl);
    await app.close();
    expect(closeDocuments).toHaveBeenCalledOnce();
    expect(closeAlerts).toHaveBeenCalledOnce();
    expect(closeReceipts).toHaveBeenCalledOnce();
    expect(closePublicState).toHaveBeenCalledOnce();
    expect(closeHistory).toHaveBeenCalledOnce();
  });

  it('redacts initialization failures', () => {
    const privateDetail =
      'postgresql://private@database.internal/project_dino select secret';
    const connect = vi.fn(() => {
      throw new Error(privateDetail);
    });
    let error: unknown;

    try {
      createApiRuntime(authorizedServer(), {
        connectPublicDocuments: connect,
        logger: false
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('API runtime initialization failed.');
    expect(JSON.stringify(error)).not.toContain(privateDetail);
  });
});
