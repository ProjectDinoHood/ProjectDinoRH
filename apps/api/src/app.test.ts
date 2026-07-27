import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assetsResponseSchema,
  networkStatusSchema,
  openAlertsResponseSchema,
  operationsSecurityPolicySchema,
  passportEvidenceExportSchema,
  receiptResponseSchema,
  type AlertAcknowledgement,
  type AssetSummary
} from '@project-dino/contracts';
import { buildApp } from './app.js';
import type {
  PublicAlertPort,
  PublicDocumentPort,
  PublicHistoryPort,
  PublicStatePort,
  ReceiptObservationPort,
  WalletObservationPort
} from './ports.js';

const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

describe('public API', () => {
  const operationsPolicy = operationsSecurityPolicySchema.parse({});
  const actorRef = 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a';
  const acknowledgementRequest = {
    requestId: '018f6f4f-4e26-7e9a-9f3f-42f951c9f47b',
    expectedVersion: 0,
    reasonFamily: 'investigation_started' as const
  };
  const transactionHash = `0x${'a'.repeat(64)}`;
  const sampleAsset: AssetSummary = {
    id: 'sample-asset',
    name: 'Synthetic Asset',
    symbol: 'SAMPLE',
    chainId: 31337,
    contractAddress: '0x0000000000000000000000000000000000000002',
    status: 'observed',
    facts: []
  };
  const publicState: PublicStatePort = {
    findAsset: (assetId) =>
      Promise.resolve(assetId === sampleAsset.id ? sampleAsset : null),
    getNetworkStatus: () =>
      Promise.resolve({
        networkName: 'Synthetic EVM',
        chainId: 31337,
        status: 'unavailable',
        latestObservedBlock: 100,
        providerAgreement: 'unknown',
        accessEnabled: false,
        checkedAt: '2026-07-13T00:00:00.000Z'
      }),
    listAssets: () =>
      Promise.resolve({
        data: [sampleAsset],
        asOf: '2026-07-13T00:00:00.000Z',
        qualified: false
      })
  };

  it('registers operations security at root and fails closed without trusted dependencies', async () => {
    const app = buildApp({
      clock: () => new Date('2026-07-16T12:00:00.000Z')
    });
    apps.push(app);

    const acknowledgementResponse = await app.inject({
      method: 'POST',
      url: '/ops/alerts/alert:code:synthetic/acknowledgements',
      payload: acknowledgementRequest
    });
    const publicResponse = await app.inject({ method: 'GET', url: '/health' });
    const notFoundResponse = await app.inject({
      method: 'GET',
      url: '/not-registered'
    });

    expect(acknowledgementResponse.statusCode).toBe(503);
    expect(acknowledgementResponse.json()).toEqual({
      error: 'operations_security_unavailable'
    });
    expect(acknowledgementResponse.headers['content-security-policy']).toBe(
      operationsPolicy.csp
    );
    expect(acknowledgementResponse.headers['cache-control']).toBe('no-store');
    expect(publicResponse.statusCode).toBe(200);
    expect(publicResponse.headers['content-security-policy']).toBe(
      operationsPolicy.csp
    );
    expect(publicResponse.headers['cache-control']).toBe('no-store');
    expect(notFoundResponse.statusCode).toBe(404);
    expect(notFoundResponse.headers['content-security-policy']).toBe(
      operationsPolicy.csp
    );
    expect(notFoundResponse.headers['cache-control']).toBe('no-store');
  });

  it('keeps automatic request logging disabled in the built application', async () => {
    const messages: string[] = [];
    const app = buildApp({
      logger: {
        level: 'info',
        stream: {
          write(message) {
            messages.push(message);
          }
        }
      }
    });
    apps.push(app);

    const response = await app.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(messages).toEqual([]);
  });

  it('forwards trusted operations dependencies and returns only the public projection', async () => {
    const acknowledgedAt = '2026-07-16T12:00:00.000Z';
    const acknowledgement: AlertAcknowledgement = {
      acknowledgementId: 'ack:018f6f4f-4e26-7e9a-9f3f-42f951c9f47b',
      alertId: 'alert:code:synthetic',
      requestId: acknowledgementRequest.requestId,
      expectedVersion: acknowledgementRequest.expectedVersion,
      resultingVersion: 1,
      acknowledgedAt,
      reasonFamily: acknowledgementRequest.reasonFamily,
      actorRef,
      inputHash: 'a'.repeat(64),
      beforeHash: 'b'.repeat(64),
      afterHash: 'c'.repeat(64),
      auditEventId: 'audit:018f6f4f-4e26-7e9a-9f3f-42f951c9f47b'
    };
    const authenticate = vi.fn(() => Promise.resolve({ actorRef }));
    const acknowledge = vi.fn(() => Promise.resolve(acknowledgement));
    const app = buildApp({
      clock: () => new Date(acknowledgedAt),
      operationsSecurity: {
        authenticator: { authenticate },
        acknowledgement: { acknowledge }
      }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: `/ops/alerts/${acknowledgement.alertId}/acknowledgements`,
      payload: acknowledgementRequest
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      acknowledgementId: acknowledgement.acknowledgementId,
      alertId: acknowledgement.alertId,
      requestId: acknowledgement.requestId,
      resultingVersion: acknowledgement.resultingVersion,
      acknowledgedAt: acknowledgement.acknowledgedAt,
      reasonFamily: acknowledgement.reasonFamily,
      auditEventId: acknowledgement.auditEventId
    });
    expect(authenticate).toHaveBeenCalledOnce();
    expect(acknowledge).toHaveBeenCalledWith({
      alertId: acknowledgement.alertId,
      actorRef,
      acknowledgedAt,
      ...acknowledgementRequest
    });
  });

  it('returns an unqualified empty catalog before network configuration', async () => {
    const app = buildApp({
      clock: () => new Date('2026-07-13T00:01:00.000Z')
    });
    apps.push(app);
    const response = await app.inject({ method: 'GET', url: '/assets' });

    const body = assetsResponseSchema.parse(response.json());

    expect(response.statusCode).toBe(200);
    expect(body.data).toEqual([]);
    expect(body.asOf).toBe('2026-07-13T00:01:00.000Z');
    expect(body.qualified).toBe(false);
  });

  it('redacts incoherent qualified catalog responses', async () => {
    const incoherentCatalogs = [
      {
        data: [] as AssetSummary[],
        asOf: '2026-07-13T00:01:00.000Z',
        qualified: true as const
      },
      {
        data: [{ ...sampleAsset, status: 'stale' as const }],
        asOf: '2026-07-13T00:01:00.000Z',
        qualified: true as const
      }
    ];

    for (const catalog of incoherentCatalogs) {
      const app = buildApp({
        publicState: {
          ...publicState,
          listAssets: () => Promise.resolve(catalog)
        }
      });
      apps.push(app);
      const response = await app.inject({ method: 'GET', url: '/assets' });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'catalog_unavailable' });
      expect(response.body).not.toContain(sampleAsset.contractAddress);
    }
  });

  it('redacts oversized configured catalog responses', async () => {
    const data: AssetSummary[] = Array.from({ length: 101 }, (_, index) => ({
      ...sampleAsset,
      id: `asset-${String(index)}`,
      contractAddress: `0x${index.toString(16).padStart(40, '0')}`
    }));
    const app = buildApp({
      publicState: {
        ...publicState,
        listAssets: () =>
          Promise.resolve({
            data,
            asOf: '2026-07-19T00:00:00.000Z',
            qualified: false
          })
      }
    });
    apps.push(app);
    const response = await app.inject({ method: 'GET', url: '/assets' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'catalog_unavailable' });
    expect(response.body).not.toContain('asset-100');
  });

  it('redacts oversized configured asset fact collections', async () => {
    const facts = Array.from({ length: 501 }, (_, index) => ({
      category: 'other' as const,
      label: `Fact ${String(index)}`,
      value: `fact-${String(index)}`,
      source: 'observed_onchain' as const,
      observedAt: null,
      reference: null
    }));
    const app = buildApp({
      publicState: {
        ...publicState,
        listAssets: () =>
          Promise.resolve({
            data: [{ ...sampleAsset, facts }],
            asOf: '2026-07-19T00:00:00.000Z',
            qualified: false
          })
      }
    });
    apps.push(app);
    const response = await app.inject({ method: 'GET', url: '/assets' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'catalog_unavailable' });
    expect(response.body).not.toContain('fact-500');
  });

  it('redacts duplicate configured catalog asset IDs', async () => {
    const conflictingAddress = '0x0000000000000000000000000000000000000003';
    const app = buildApp({
      publicState: {
        ...publicState,
        listAssets: () =>
          Promise.resolve({
            data: [
              sampleAsset,
              {
                ...sampleAsset,
                name: 'Conflicting asset',
                contractAddress: conflictingAddress
              }
            ],
            asOf: '2026-07-19T00:00:00.000Z',
            qualified: false
          })
      }
    });
    apps.push(app);
    const response = await app.inject({ method: 'GET', url: '/assets' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'catalog_unavailable' });
    expect(response.body).not.toContain(conflictingAddress);
  });

  it('redacts duplicate configured catalog network identities', async () => {
    const conflictingAssetId = 'conflicting-network-asset';
    const contractAddress = '0x00000000000000000000000000000000000000ab';
    const app = buildApp({
      publicState: {
        ...publicState,
        listAssets: () =>
          Promise.resolve({
            data: [
              { ...sampleAsset, contractAddress },
              {
                ...sampleAsset,
                id: conflictingAssetId,
                name: 'Conflicting network asset',
                contractAddress: '0x00000000000000000000000000000000000000AB'
              }
            ],
            asOf: '2026-07-19T00:00:00.000Z',
            qualified: false
          })
      }
    });
    apps.push(app);
    const response = await app.inject({ method: 'GET', url: '/assets' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'catalog_unavailable' });
    expect(response.body).not.toContain(conflictingAssetId);
  });

  it('reports Access as disabled', async () => {
    const app = buildApp({
      clock: () => new Date('2026-07-13T00:01:00.000Z')
    });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/network/status'
    });

    const body = networkStatusSchema.parse(response.json());

    expect(response.statusCode).toBe(200);
    expect(body.accessEnabled).toBe(false);
    expect(body.checkedAt).toBe('2026-07-13T00:01:00.000Z');
  });

  it('redacts unconfigured fallback clock failures', async () => {
    const throwing = buildApp({
      clock: () => {
        throw new Error('private clock detail');
      }
    });
    const invalid = buildApp({ clock: () => new Date(Number.NaN) });
    apps.push(throwing, invalid);

    for (const app of [throwing, invalid]) {
      const requests = [
        ['/assets', 'catalog_unavailable'],
        ['/network/status', 'network_status_unavailable']
      ] as const;
      for (const [url, error] of requests) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ error });
        expect(response.body).not.toContain('private clock detail');
      }
    }
  });

  it('returns catalog and network data only through the public state port', async () => {
    const app = buildApp({ publicState });
    apps.push(app);

    const assetsResponse = await app.inject({ method: 'GET', url: '/assets' });
    const networkResponse = await app.inject({
      method: 'GET',
      url: '/network/status'
    });

    expect(assetsResponse.statusCode).toBe(200);
    expect(assetsResponse.json()).toMatchObject({
      data: [{ id: sampleAsset.id }],
      qualified: false
    });
    expect(networkResponse.statusCode).toBe(200);
    expect(networkResponse.json()).toMatchObject({
      networkName: 'Synthetic EVM',
      latestObservedBlock: 100,
      providerAgreement: 'unknown',
      accessEnabled: false
    });
  });

  it('uses live economic network status when persisted observation is absent', async () => {
    const getNetworkStatus = vi.fn(() =>
      Promise.resolve({
        networkName: 'Robinhood Chain',
        chainId: 4663,
        status: 'degraded' as const,
        latestObservedBlock: 123,
        providerAgreement: 'unknown' as const,
        accessEnabled: false as const,
        checkedAt: '2026-07-27T20:00:00.000Z'
      })
    );
    const app = buildApp({ networkStatus: { getNetworkStatus } });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/network/status'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      networkName: 'Robinhood Chain',
      latestObservedBlock: 123,
      providerAgreement: 'unknown'
    });
    expect(getNetworkStatus).toHaveBeenCalledOnce();
  });

  it('preserves not found through a configured public state port', async () => {
    const app = buildApp({ publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/missing-asset'
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'asset_not_found' });
  });

  it('rejects invalid asset identifiers before dependency access', async () => {
    let lookupCalls = 0;
    const app = buildApp({
      publicAlerts: { listOpen: () => Promise.resolve([]) },
      publicDocuments: { listForAsset: () => Promise.resolve([]) },
      publicHistory: { listForAsset: () => Promise.resolve([]) },
      publicState: {
        ...publicState,
        findAsset: () => {
          lookupCalls += 1;
          return Promise.resolve(sampleAsset);
        }
      }
    });
    apps.push(app);
    const invalidAssetId = 'a'.repeat(81);
    const routes = [
      `/assets/${invalidAssetId}`,
      `/assets/${invalidAssetId}/documents`,
      `/assets/${invalidAssetId}/history`,
      `/assets/${invalidAssetId}/evidence-export`,
      `/assets/${invalidAssetId}/alerts`
    ];

    const responses = await Promise.all(
      routes.map((url) => app.inject({ method: 'GET', url }))
    );

    expect(responses.map((response) => response.statusCode)).toEqual([
      404, 404, 404, 404, 404
    ]);
    for (const response of responses) {
      expect(response.json()).toEqual({ error: 'asset_not_found' });
    }
    expect(lookupCalls).toBe(0);
  });

  it('redacts cross-asset lookup results across asset routes', async () => {
    const app = buildApp({
      publicAlerts: { listOpen: () => Promise.resolve([]) },
      publicDocuments: { listForAsset: () => Promise.resolve([]) },
      publicHistory: { listForAsset: () => Promise.resolve([]) },
      publicState: {
        ...publicState,
        findAsset: () => Promise.resolve(sampleAsset)
      }
    });
    apps.push(app);

    const requests = [
      ['/assets/other-asset', 'asset_unavailable'],
      ['/assets/other-asset/documents', 'documents_unavailable'],
      ['/assets/other-asset/history', 'history_unavailable'],
      ['/assets/other-asset/evidence-export', 'evidence_export_unavailable'],
      ['/assets/other-asset/alerts', 'alerts_unavailable']
    ] as const;
    const responses = await Promise.all(
      requests.map(([url]) => app.inject({ method: 'GET', url }))
    );

    responses.forEach((response, index) => {
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: requests[index]?.[1] });
      expect(response.body).not.toContain(sampleAsset.contractAddress);
    });
  });

  it('redacts supporting evidence not bound to the route asset', async () => {
    const crossAsset = buildApp({
      publicDocuments: {
        listForAsset: () =>
          Promise.resolve([
            {
              id: 'document:other',
              assetId: 'other-asset',
              title: 'Other asset document',
              version: '1',
              url: 'https://issuer.example/other.pdf',
              sha256: 'a'.repeat(64),
              publishedAt: '2026-07-13T00:00:00.000Z',
              source: 'declared_by_issuer',
              publisher: 'Synthetic issuer',
              rightsEvidenceId: 'rights:other'
            }
          ])
      },
      publicHistory: {
        listForAsset: () =>
          Promise.resolve([
            {
              id: 'event:other',
              assetId: 'other-asset',
              transactionHash: `0x${'b'.repeat(64)}`,
              blockNumber: '100',
              logIndex: 0,
              eventName: 'Transfer',
              finality: 'final',
              observedAt: '2026-07-13T00:01:00.000Z',
              finalizedAt: '2026-07-13T00:02:00.000Z',
              source: 'observed_onchain'
            }
          ])
      },
      publicAlerts: {
        listOpen: () =>
          Promise.resolve([
            {
              id: 'alert:other',
              networkId: 'network:synthetic',
              assetId: 'other-asset',
              type: 'code',
              severity: 'critical',
              status: 'open',
              evidenceEventId: null,
              openedAt: '2026-07-13T00:03:00.000Z'
            }
          ])
      },
      publicState
    });
    const networkOnlyAlert = buildApp({
      publicAlerts: {
        listOpen: () =>
          Promise.resolve([
            {
              id: 'alert:provider',
              networkId: 'network:synthetic',
              assetId: null,
              type: 'provider',
              severity: 'warning',
              status: 'open',
              evidenceEventId: null,
              openedAt: '2026-07-13T00:04:00.000Z'
            }
          ])
      },
      publicState
    });
    apps.push(crossAsset, networkOnlyAlert);

    const requests = [
      [crossAsset, '/assets/sample-asset/documents', 'documents_unavailable'],
      [crossAsset, '/assets/sample-asset/history', 'history_unavailable'],
      [crossAsset, '/assets/sample-asset/alerts', 'alerts_unavailable'],
      [networkOnlyAlert, '/assets/sample-asset/alerts', 'alerts_unavailable']
    ] as const;

    for (const [app, url, error] of requests) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error });
      expect(response.body).not.toContain('other-asset');
    }
  });

  it('redacts failed and malformed public state reads', async () => {
    const failed = buildApp({
      publicState: {
        findAsset: () => Promise.reject(new Error('private repository detail')),
        getNetworkStatus: () =>
          Promise.reject(new Error('private repository detail')),
        listAssets: () => Promise.reject(new Error('private repository detail'))
      }
    });
    const malformed = buildApp({
      publicState: {
        findAsset: () => Promise.resolve({ ...sampleAsset, name: '' }),
        getNetworkStatus: () =>
          Promise.resolve({
            networkName: 'Synthetic EVM',
            chainId: 31337,
            status: 'unavailable',
            latestObservedBlock: 100,
            providerAgreement: 'unknown',
            accessEnabled: false,
            checkedAt: 'invalid'
          }),
        listAssets: () =>
          Promise.resolve({
            data: [sampleAsset],
            asOf: 'invalid',
            qualified: false
          })
      }
    });
    apps.push(failed, malformed);

    for (const app of [failed, malformed]) {
      const requests = [
        ['/assets', 'catalog_unavailable'],
        ['/assets/sample-asset', 'asset_unavailable'],
        ['/network/status', 'network_status_unavailable']
      ] as const;
      for (const [url, error] of requests) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ error });
        expect(response.body).not.toContain('private repository detail');
      }
    }
  });

  it('rejects malformed wallet addresses', async () => {
    const app = buildApp();
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/not-an-address/holdings'
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_wallet_address' });
  });

  it('fails closed when no observation network is configured', async () => {
    const app = buildApp();
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/0x0000000000000000000000000000000000000001/holdings'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'network_not_configured' });
  });

  it('returns qualified holdings only through the observation port', async () => {
    const walletObservation: WalletObservationPort = {
      getHoldings: (address) =>
        Promise.resolve({
          address,
          networkName: 'Synthetic EVM',
          chainId: 31337,
          blockNumber: '100',
          blockHash: `0x${'a'.repeat(64)}`,
          holdings: [
            {
              assetId: 'sample-asset',
              symbol: 'SAMPLE',
              balance: '2500000',
              decimals: 6,
              blockNumber: '100',
              finality: 'final',
              source: 'observed_onchain'
            }
          ],
          providerAgreement: 'agreed',
          qualified: true,
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ walletObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/0x0000000000000000000000000000000000000001/holdings'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      networkName: 'Synthetic EVM',
      providerAgreement: 'agreed',
      qualified: true
    });
  });

  it('redacts a holdings response for a different wallet', async () => {
    const foreignAddress = '0x0000000000000000000000000000000000000002';
    const walletObservation: WalletObservationPort = {
      getHoldings: () =>
        Promise.resolve({
          address: foreignAddress,
          networkName: 'Synthetic EVM',
          chainId: 31337,
          blockNumber: '100',
          blockHash: `0x${'a'.repeat(64)}`,
          holdings: [],
          providerAgreement: 'agreed',
          qualified: true,
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ walletObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/0x0000000000000000000000000000000000000001/holdings'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'holdings_unavailable' });
    expect(response.body).not.toContain(foreignAddress);
  });

  it('accepts case-only differences in the response wallet', async () => {
    const walletObservation: WalletObservationPort = {
      getHoldings: (address) =>
        Promise.resolve({
          address: address.toLowerCase(),
          networkName: 'Synthetic EVM',
          chainId: 31337,
          blockNumber: '100',
          blockHash: `0x${'a'.repeat(64)}`,
          holdings: [],
          providerAgreement: 'agreed',
          qualified: true,
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ walletObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/holdings'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      address: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      qualified: true
    });
  });

  it('redacts unavailable holdings evidence', async () => {
    const walletObservation: WalletObservationPort = {
      getHoldings: () => Promise.reject(new Error('private provider detail'))
    };
    const app = buildApp({ walletObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/wallets/0x0000000000000000000000000000000000000001/holdings'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'holdings_unavailable' });
    expect(response.body).not.toContain('private provider detail');
  });

  it('returns only validated public documents for configured assets', async () => {
    const inputs: Array<{ assetId: string; limit: number }> = [];
    const publicDocuments: PublicDocumentPort = {
      listForAsset: (input) => {
        inputs.push(input);
        return Promise.resolve([
          {
            id: 'sample-memo',
            assetId: 'sample-asset',
            title: 'Synthetic memorandum',
            version: '1',
            url: 'https://issuer.example/documents/sample.pdf',
            sha256: 'a'.repeat(64),
            publishedAt: '2026-07-13T00:00:00.000Z',
            source: 'declared_by_issuer',
            publisher: 'Synthetic issuer',
            rightsEvidenceId: 'synthetic-rights-1'
          }
        ]);
      }
    };
    const app = buildApp({ publicDocuments, publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/documents'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      data: [
        {
          id: 'sample-memo',
          rightsEvidenceId: 'synthetic-rights-1',
          source: 'declared_by_issuer'
        }
      ]
    });
    expect(inputs).toEqual([{ assetId: sampleAsset.id, limit: 100 }]);
  });

  it('redacts duplicate configured public document IDs', async () => {
    const conflictingUrl = 'https://issuer.example/documents/conflicting.pdf';
    const document = {
      id: 'sample-memo',
      assetId: 'sample-asset',
      title: 'Synthetic memorandum',
      version: '1',
      url: 'https://issuer.example/documents/sample.pdf',
      sha256: 'a'.repeat(64),
      publishedAt: '2026-07-13T00:00:00.000Z',
      source: 'declared_by_issuer' as const,
      publisher: 'Synthetic issuer',
      rightsEvidenceId: 'synthetic-rights-1'
    };
    const publicDocuments: PublicDocumentPort = {
      listForAsset: () =>
        Promise.resolve([
          document,
          {
            ...document,
            url: conflictingUrl,
            sha256: 'b'.repeat(64),
            rightsEvidenceId: 'synthetic-rights-2'
          }
        ])
    };
    const app = buildApp({ publicDocuments, publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/documents'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'documents_unavailable' });
    expect(response.body).not.toContain(conflictingUrl);
  });

  it('fails document reads closed without exposing repository errors', async () => {
    const missing = buildApp({ publicState });
    apps.push(missing);
    const missingResponse = await missing.inject({
      method: 'GET',
      url: '/assets/sample-asset/documents'
    });
    expect(missingResponse.statusCode).toBe(503);
    expect(missingResponse.json()).toEqual({
      error: 'document_store_not_configured'
    });

    const failing = buildApp({
      publicState,
      publicDocuments: {
        listForAsset: () =>
          Promise.reject(new Error('private repository detail'))
      }
    });
    apps.push(failing);
    const failingResponse = await failing.inject({
      method: 'GET',
      url: '/assets/sample-asset/documents'
    });
    expect(failingResponse.statusCode).toBe(503);
    expect(failingResponse.json()).toEqual({ error: 'documents_unavailable' });
    expect(failingResponse.body).not.toContain('private repository detail');
  });

  it('redacts asset lookup failures across Passport supporting reads', async () => {
    const app = buildApp({
      publicAlerts: { listOpen: () => Promise.resolve([]) },
      publicDocuments: { listForAsset: () => Promise.resolve([]) },
      publicHistory: { listForAsset: () => Promise.resolve([]) },
      publicState: {
        ...publicState,
        findAsset: () =>
          Promise.reject(new Error('private public-state detail'))
      }
    });
    apps.push(app);

    const requests = [
      ['/assets/sample-asset/documents', 'documents_unavailable'],
      ['/assets/sample-asset/history', 'history_unavailable'],
      ['/assets/sample-asset/alerts', 'alerts_unavailable']
    ] as const;
    for (const [url, error] of requests) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error });
      expect(response.body).not.toContain('private public-state detail');
    }
  });

  it('fails history reads closed when persistence is unconfigured', async () => {
    const app = buildApp({ publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/history'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'history_store_not_configured' });
  });

  it('returns bounded finalized asset history through the history port', async () => {
    const inputs: Array<{ assetId: string; limit: number }> = [];
    const publicHistory: PublicHistoryPort = {
      listForAsset: (input) => {
        inputs.push(input);
        return Promise.resolve([
          {
            id: 'event:sample:100:0',
            assetId: sampleAsset.id,
            transactionHash: `0x${'b'.repeat(64)}`,
            blockNumber: '100',
            logIndex: 0,
            eventName: 'Transfer',
            finality: 'final',
            observedAt: '2026-07-13T00:00:00.000Z',
            finalizedAt: '2026-07-13T00:01:00.000Z',
            source: 'observed_onchain'
          }
        ]);
      }
    };
    const app = buildApp({
      clock: () => new Date('2026-07-13T00:02:00.000Z'),
      publicHistory,
      publicState
    });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/history'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      asOf: '2026-07-13T00:02:00.000Z',
      data: [{ eventName: 'Transfer', finality: 'final' }]
    });
    expect(inputs).toEqual([{ assetId: sampleAsset.id, limit: 100 }]);
  });

  it('fails conflicting finalized history identities closed', async () => {
    const conflictingTransactionHash = `0x${'c'.repeat(64)}`;
    const first = {
      id: 'event:sample:100:0',
      assetId: sampleAsset.id,
      transactionHash: `0x${'b'.repeat(64)}`,
      blockNumber: '100',
      logIndex: 0,
      eventName: 'Transfer',
      finality: 'final' as const,
      observedAt: '2026-07-13T00:00:00.000Z',
      finalizedAt: '2026-07-13T00:01:00.000Z',
      source: 'observed_onchain' as const
    };
    const app = buildApp({
      publicHistory: {
        listForAsset: () =>
          Promise.resolve([
            first,
            {
              ...first,
              transactionHash: conflictingTransactionHash,
              logIndex: 1
            }
          ])
      },
      publicState
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/history'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'history_unavailable' });
    expect(response.body).not.toContain(conflictingTransactionHash);
  });

  it('redacts failed and malformed history reads', async () => {
    const failed = buildApp({
      publicHistory: {
        listForAsset: () =>
          Promise.reject(new Error('private repository detail'))
      },
      publicState
    });
    const malformed = buildApp({
      publicHistory: {
        listForAsset: () =>
          Promise.resolve([
            {
              id: 'event:malformed',
              assetId: sampleAsset.id,
              transactionHash: `0x${'b'.repeat(64)}`,
              blockNumber: '100',
              logIndex: 0,
              eventName: '',
              finality: 'final',
              observedAt: '2026-07-13T00:00:00.000Z',
              finalizedAt: '2026-07-13T00:01:00.000Z',
              source: 'observed_onchain'
            }
          ])
      },
      publicState
    });
    apps.push(failed, malformed);

    for (const app of [failed, malformed]) {
      const response = await app.inject({
        method: 'GET',
        url: '/assets/sample-asset/history'
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'history_unavailable' });
      expect(response.body).not.toContain('private repository detail');
    }
  });

  it('fails alert reads closed when persistence is unconfigured', async () => {
    const app = buildApp({ publicState });
    apps.push(app);

    for (const url of ['/alerts', '/assets/sample-asset/alerts']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        error: 'alert_store_not_configured'
      });
    }
  });

  it('returns validated global and asset-filtered open alerts', async () => {
    const responseTime = new Date('2026-07-14T11:05:00.000Z');
    let clockCalls = 0;
    const clock = () => {
      clockCalls += 1;
      return responseTime;
    };
    const alert = {
      id: 'alert:code:synthetic',
      networkId: 'network:synthetic',
      assetId: sampleAsset.id,
      type: 'code' as const,
      severity: 'critical' as const,
      status: 'open' as const,
      evidenceEventId: 'event:synthetic',
      openedAt: '2026-07-14T11:00:00.000Z'
    };
    const inputs: Array<{ assetId?: string; limit: number }> = [];
    const publicAlerts: PublicAlertPort = {
      listOpen: (input) => {
        inputs.push(input);
        return Promise.resolve([alert]);
      }
    };
    const app = buildApp({
      clock,
      publicAlerts,
      publicState
    });
    apps.push(app);

    const globalResponse = await app.inject({ method: 'GET', url: '/alerts' });
    const assetResponse = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/alerts'
    });
    const globalBody = openAlertsResponseSchema.parse(globalResponse.json());
    const assetBody = openAlertsResponseSchema.parse(assetResponse.json());

    expect(globalResponse.statusCode).toBe(200);
    expect(globalBody).toEqual({
      data: [alert],
      asOf: responseTime.toISOString()
    });
    expect(assetResponse.statusCode).toBe(200);
    expect(assetBody).toEqual({
      data: [alert],
      asOf: responseTime.toISOString()
    });
    expect(clockCalls).toBe(2);
    expect(inputs).toEqual([
      { limit: 100 },
      { assetId: sampleAsset.id, limit: 100 }
    ]);
  });

  it('redacts failed and malformed alert reads', async () => {
    const failed = buildApp({
      publicAlerts: {
        listOpen: () =>
          Promise.reject(new Error('private alert repository detail'))
      },
      publicState
    });
    const malformed = buildApp({
      publicAlerts: {
        listOpen: () =>
          Promise.resolve([
            {
              id: 'alert:code:synthetic',
              networkId: 'network:synthetic',
              assetId: sampleAsset.id,
              type: 'code',
              severity: 'critical',
              status: 'open',
              evidenceEventId: null,
              openedAt: 'invalid'
            }
          ])
      },
      publicState
    });
    apps.push(failed, malformed);

    for (const app of [failed, malformed]) {
      for (const url of ['/alerts', '/assets/sample-asset/alerts']) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toEqual({ error: 'alerts_unavailable' });
        expect(response.body).not.toContain('private alert repository detail');
      }
    }
  });

  it('returns one bounded public evidence attachment', async () => {
    const alertInputs: Array<{ assetId?: string; limit: number }> = [];
    const documentInputs: Array<{ assetId: string; limit: number }> = [];
    const historyInputs: Array<{ assetId: string; limit: number }> = [];
    const publicDocuments: PublicDocumentPort = {
      listForAsset: (input) => {
        documentInputs.push(input);
        return Promise.resolve([
          {
            id: 'document:synthetic',
            assetId: sampleAsset.id,
            title: 'Synthetic public document',
            version: '1',
            url: 'https://issuer.example/synthetic.pdf',
            sha256: 'a'.repeat(64),
            publishedAt: '2026-07-13T00:00:00.000Z',
            source: 'declared_by_issuer',
            publisher: 'Synthetic issuer',
            rightsEvidenceId: 'rights:synthetic'
          }
        ]);
      }
    };
    const publicAlerts: PublicAlertPort = {
      listOpen: (input) => {
        alertInputs.push(input);
        return Promise.resolve([
          {
            id: 'alert:synthetic',
            networkId: 'network:synthetic',
            assetId: sampleAsset.id,
            type: 'supply',
            severity: 'warning',
            status: 'open',
            evidenceEventId: null,
            openedAt: '2026-07-13T00:01:00.000Z'
          }
        ]);
      }
    };
    const publicHistory: PublicHistoryPort = {
      listForAsset: (input) => {
        historyInputs.push(input);
        return Promise.resolve([
          {
            id: 'event:synthetic',
            assetId: sampleAsset.id,
            transactionHash: `0x${'b'.repeat(64)}`,
            blockNumber: '100',
            logIndex: 0,
            eventName: 'Transfer',
            finality: 'final',
            observedAt: '2026-07-13T00:02:00.000Z',
            finalizedAt: '2026-07-13T00:03:00.000Z',
            source: 'observed_onchain'
          }
        ]);
      }
    };
    const app = buildApp({
      clock: () => new Date('2026-07-13T00:04:00.000Z'),
      publicAlerts,
      publicDocuments,
      publicHistory,
      publicState
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/assets/sample-asset/evidence-export'
    });
    const evidence = passportEvidenceExportSchema.parse(response.json());

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-disposition']).toBe(
      'attachment; filename="project-dino-passport-evidence.json"'
    );
    expect(evidence).toMatchObject({
      schemaVersion: '1.0.0',
      generatedAt: '2026-07-13T00:04:00.000Z',
      asset: { id: sampleAsset.id },
      documents: [{ assetId: sampleAsset.id }],
      alerts: [{ assetId: sampleAsset.id }],
      history: [{ assetId: sampleAsset.id }]
    });
    expect(alertInputs).toEqual([{ assetId: sampleAsset.id, limit: 100 }]);
    expect(documentInputs).toEqual([{ assetId: sampleAsset.id, limit: 100 }]);
    expect(historyInputs).toEqual([{ assetId: sampleAsset.id, limit: 100 }]);
  });

  it('fails evidence exports closed when a source is missing or fails', async () => {
    const missing = buildApp({ publicState });
    apps.push(missing);
    const missingResponse = await missing.inject({
      method: 'GET',
      url: '/assets/sample-asset/evidence-export'
    });
    expect(missingResponse.statusCode).toBe(503);
    expect(missingResponse.json()).toEqual({
      error: 'evidence_export_unavailable'
    });

    const failing = buildApp({
      publicState,
      publicDocuments: { listForAsset: () => Promise.resolve([]) },
      publicAlerts: {
        listOpen: () => Promise.reject(new Error('private repository detail'))
      },
      publicHistory: { listForAsset: () => Promise.resolve([]) }
    });
    apps.push(failing);
    const failingResponse = await failing.inject({
      method: 'GET',
      url: '/assets/sample-asset/evidence-export'
    });
    expect(failingResponse.statusCode).toBe(503);
    expect(failingResponse.json()).toEqual({
      error: 'evidence_export_unavailable'
    });
    expect(failingResponse.body).not.toContain('private repository detail');

    const stateFailure = buildApp({
      publicState: {
        ...publicState,
        findAsset: () =>
          Promise.reject(new Error('private public-state detail'))
      },
      publicDocuments: { listForAsset: () => Promise.resolve([]) },
      publicAlerts: { listOpen: () => Promise.resolve([]) },
      publicHistory: { listForAsset: () => Promise.resolve([]) }
    });
    apps.push(stateFailure);
    const stateFailureResponse = await stateFailure.inject({
      method: 'GET',
      url: '/assets/sample-asset/evidence-export'
    });
    expect(stateFailureResponse.statusCode).toBe(503);
    expect(stateFailureResponse.json()).toEqual({
      error: 'evidence_export_unavailable'
    });
    expect(stateFailureResponse.body).not.toContain(
      'private public-state detail'
    );
  });

  it('rejects evidence exports for assets outside the catalog', async () => {
    const app = buildApp({ publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/missing-asset/evidence-export'
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'asset_not_found' });
  });

  it('rejects alert reads for assets outside the catalog', async () => {
    const publicAlerts: PublicAlertPort = {
      listOpen: () => Promise.resolve([])
    };
    const app = buildApp({ publicAlerts, publicState });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/assets/missing-asset/alerts'
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'asset_not_found' });
  });

  it('rejects malformed transaction hashes without calling the receipt port', async () => {
    let calls = 0;
    const receiptObservation: ReceiptObservationPort = {
      getReceipt: () => {
        calls += 1;
        return Promise.resolve(null);
      }
    };
    const app = buildApp({ receiptObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: '/receipts/not-a-transaction-hash'
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_transaction_hash' });
    expect(calls).toBe(0);
  });

  it('fails receipt lookup closed without network configuration', async () => {
    const app = buildApp();
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: `/receipts/${transactionHash}`
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'network_not_configured' });
  });

  it('returns not found only through a configured receipt port', async () => {
    const receiptObservation: ReceiptObservationPort = {
      getReceipt: () => Promise.resolve(null)
    };
    const app = buildApp({ receiptObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: `/receipts/${transactionHash}`
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'receipt_not_found' });
  });

  it('rejects receipts for a different transaction', async () => {
    const foreignHash = `0x${'c'.repeat(64)}`;
    const receiptObservation: ReceiptObservationPort = {
      getReceipt: () =>
        Promise.resolve({
          transactionHash: foreignHash,
          network: {
            name: 'Robinhood Chain',
            chainId: 4663,
            gasAsset: 'ETH'
          },
          status: 'final',
          blockNumber: '100',
          blockHash: `0x${'b'.repeat(64)}`,
          assetDeltas: [],
          paymentDeltas: [],
          policyReferenceId: 'policy:synthetic:1',
          recordStatus: 'mismatched',
          source: 'observed_onchain',
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ receiptObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: `/receipts/${transactionHash}`
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'receipt_unavailable' });
    expect(response.body).not.toContain(foreignHash);
  });

  it('matches receipt transaction hashes without case sensitivity', async () => {
    const uppercaseHash = `0x${'A'.repeat(64)}`;
    const receiptObservation: ReceiptObservationPort = {
      getReceipt: () =>
        Promise.resolve({
          transactionHash,
          network: {
            name: 'Robinhood Chain',
            chainId: 4663,
            gasAsset: 'ETH'
          },
          status: 'final',
          blockNumber: '100',
          blockHash: `0x${'b'.repeat(64)}`,
          assetDeltas: [],
          paymentDeltas: [],
          policyReferenceId: 'policy:synthetic:1',
          recordStatus: 'mismatched',
          source: 'observed_onchain',
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ receiptObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: `/receipts/${uppercaseHash}`
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ transactionHash });
  });

  it('redacts failed and malformed receipt reads', async () => {
    const failed = buildApp({
      receiptObservation: {
        getReceipt: () => Promise.reject(new Error('private repository detail'))
      }
    });
    const malformed = buildApp({
      receiptObservation: {
        getReceipt: (requestedHash) =>
          Promise.resolve({
            transactionHash: requestedHash,
            network: {
              name: 'Robinhood Chain',
              chainId: 4663,
              gasAsset: 'ETH'
            },
            status: 'final',
            blockNumber: '100',
            blockHash: `0x${'b'.repeat(64)}`,
            assetDeltas: [],
            paymentDeltas: [],
            policyReferenceId: 'policy:synthetic:1',
            recordStatus: 'mismatched',
            source: 'observed_onchain',
            observedAt: 'invalid'
          })
      }
    });
    apps.push(failed, malformed);

    for (const app of [failed, malformed]) {
      const response = await app.inject({
        method: 'GET',
        url: `/receipts/${transactionHash}`
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'receipt_unavailable' });
      expect(response.body).not.toContain('private repository detail');
    }
  });

  it('returns only schema-validated public receipts', async () => {
    const receiptObservation: ReceiptObservationPort = {
      getReceipt: (requestedHash) =>
        Promise.resolve({
          transactionHash: requestedHash,
          network: {
            name: 'Robinhood Chain',
            chainId: 4663,
            gasAsset: 'ETH'
          },
          status: 'final',
          blockNumber: '100',
          blockHash: `0x${'b'.repeat(64)}`,
          assetDeltas: [],
          paymentDeltas: [],
          policyReferenceId: 'policy:synthetic:1',
          recordStatus: 'mismatched',
          source: 'observed_onchain',
          observedAt: '2026-07-13T00:00:00.000Z'
        })
    };
    const app = buildApp({ receiptObservation });
    apps.push(app);
    const response = await app.inject({
      method: 'GET',
      url: `/receipts/${transactionHash}`
    });
    const body = receiptResponseSchema.parse(response.json());

    expect(response.statusCode).toBe(200);
    expect(body.recordStatus).toBe('mismatched');
    expect(body.transactionHash).toBe(transactionHash);
  });
});
