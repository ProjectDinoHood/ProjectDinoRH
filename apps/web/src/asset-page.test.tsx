import type { AssetSummary } from '@project-dino/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetPage } from './asset-page.js';

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/assets/synthetic-asset']}>
        <Routes>
          <Route path="/assets/:assetId" element={<AssetPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const assetStatusCases: Array<[AssetSummary['status'], string]> = [
  ['observed', 'Evidence is observed for the stated times and sources.'],
  [
    'stale',
    'Evidence is stale. Check each observation time before relying on it.'
  ],
  [
    'disputed',
    'Sources disagree. Conflicting evidence remains visible and unresolved.'
  ],
  [
    'paused',
    'The asset is reported as paused. This does not determine legal ownership or transfer rights.'
  ],
  [
    'unavailable',
    'Current asset evidence is unavailable. Do not infer approval or current operational state.'
  ]
];

describe('Passport evidence qualification', () => {
  it('distinguishes a missing asset from temporary Passport failure', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'asset_not_found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const missingPage = renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Asset not found' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('This asset is not in the supported public manifest.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Public evidence export' })
    ).not.toBeInTheDocument();

    missingPage.unmount();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'asset_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' }
      })
    );

    renderPage();

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Asset temporarily unavailable'
      })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Passport evidence could not be loaded. Do not infer that the asset was removed or is unsupported.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText('Asset not found')).not.toBeInTheDocument();
  });

  it('renders explicit empty inspection and document states', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith('/alerts')) {
        return Promise.resolve(
          jsonResponse({ data: [], asOf: '2026-07-14T04:05:00.000Z' })
        );
      }
      if (url.endsWith('/history')) {
        return Promise.resolve(
          jsonResponse({ data: [], asOf: '2026-07-14T04:02:00.000Z' })
        );
      }
      if (url.endsWith('/documents')) {
        return Promise.resolve(
          jsonResponse({
            data: [],
            asOf: '2026-07-14T04:00:00.000Z'
          })
        );
      }
      return Promise.resolve(
        jsonResponse({
          id: 'synthetic-asset',
          name: 'Synthetic Asset',
          symbol: 'SYN',
          chainId: 31337,
          contractAddress: '0x0000000000000000000000000000000000000001',
          status: 'unavailable',
          facts: []
        })
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Synthetic Asset' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Issuer and responsible-party evidence is unavailable for this asset.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText('Contract-role evidence is unavailable for this asset.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Supply evidence is unavailable for this asset.')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Transfer-policy evidence is unavailable for this asset.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Wallet quantity alone is not presented/)
    ).toBeInTheDocument();
    expect(
      screen.getByText('Configured EVM network (31337)')
    ).toBeInTheDocument();
    expect(
      screen.getByText('0x0000000000000000000000000000000000000001')
    ).toBeInTheDocument();
    const exportRegion = screen.getByRole('region', {
      name: 'Public evidence export'
    });
    expect(
      within(exportRegion).getByRole('link', {
        name: 'Download JSON evidence export'
      })
    ).toHaveAttribute('href', '/api/assets/synthetic-asset/evidence-export');
    expect(
      within(exportRegion).getByRole('link', {
        name: 'Download JSON evidence export'
      })
    ).toHaveAttribute('download', 'project-dino-passport-evidence.json');
    expect(within(exportRegion).queryByRole('button')).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'No authorized public documents are available for this asset.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'No open operational alerts were returned for this asset.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'No finalized public events were returned for this asset.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('14 Jul 2026, 04:00 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T04:00:00.000Z'
    );
  });

  it('renders every categorized fact in exactly one inspection section', async () => {
    const factFixtures = [
      ['issuer', 'Responsible issuer', 'Synthetic issuer'],
      ['contract', 'Implementation code', 'Matched'],
      ['role', 'Pause authority', 'Synthetic multisig'],
      ['supply', 'Total supply', '1000000'],
      ['policy', 'Policy status', 'Disabled'],
      ['official_record', 'Recordkeeper designation', 'Not designated'],
      ['other', 'Upgrade posture', 'Unavailable']
    ] as const;
    const facts = factFixtures.map(([category, label, value]) => ({
      category,
      label,
      value,
      source: 'declared_by_issuer',
      observedAt: '2026-07-14T04:00:00.000Z',
      reference: 'https://issuer.example/public-evidence'
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = requestUrl(input);
        if (url.endsWith('/alerts')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-14T04:05:00.000Z' })
          );
        }
        if (url.endsWith('/history')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-14T04:02:00.000Z' })
          );
        }
        if (url.endsWith('/documents')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-14T04:01:00.000Z' })
          );
        }
        return Promise.resolve(
          jsonResponse({
            id: 'synthetic-asset',
            name: 'Synthetic Asset',
            symbol: 'SYN',
            chainId: 31337,
            contractAddress: '0x0000000000000000000000000000000000000001',
            status: 'observed',
            facts
          })
        );
      })
    );

    renderPage();

    await screen.findByRole('heading', {
      level: 1,
      name: 'Synthetic Asset'
    });
    for (const [, label] of factFixtures) {
      expect(screen.getAllByText(label)).toHaveLength(1);
    }
    expect(
      screen.getByRole('region', { name: 'Contract roles' })
    ).toHaveTextContent('Pause authority');
    expect(
      screen.getByRole('region', { name: 'Transfer policy' })
    ).toHaveTextContent('Disabled');
    expect(
      screen.getByRole('region', { name: 'Official record source' })
    ).toHaveTextContent('Not designated');
    expect(
      screen.getByRole('region', { name: 'Additional evidence' })
    ).toHaveTextContent('Upgrade posture');
    expect(screen.getAllByText('Declared by issuer')).toHaveLength(7);
    expect(screen.getAllByText('14 Jul 2026, 04:00 UTC')).toHaveLength(7);
    expect(
      screen.getAllByRole('link', { name: 'Open primary reference' })
    ).toHaveLength(7);
  });

  it('preserves stale facts and renders contract-provided times', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.endsWith('/alerts')) {
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                id: 'alert:supply:synthetic',
                networkId: 'network:synthetic',
                assetId: 'synthetic-asset',
                type: 'supply',
                severity: 'warning',
                status: 'open',
                evidenceEventId: null,
                openedAt: '2026-07-13T00:08:00.000Z'
              }
            ],
            asOf: '2026-07-13T00:10:00.000Z'
          })
        );
      }
      if (url.endsWith('/history')) {
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                id: 'event:synthetic:100:0',
                assetId: 'synthetic-asset',
                transactionHash: `0x${'b'.repeat(64)}`,
                blockNumber: '100',
                logIndex: 0,
                eventName: 'Transfer',
                finality: 'final',
                observedAt: '2026-07-13T00:06:00.000Z',
                finalizedAt: '2026-07-13T00:07:00.000Z',
                source: 'observed_onchain'
              }
            ],
            asOf: '2026-07-13T00:09:00.000Z'
          })
        );
      }
      if (url.endsWith('/documents')) {
        return Promise.resolve(
          jsonResponse({
            data: [
              {
                id: 'synthetic-memorandum',
                assetId: 'synthetic-asset',
                title: 'Synthetic offering memorandum',
                version: '1',
                url: 'https://issuer.example/synthetic-memorandum.pdf',
                sha256: 'a'.repeat(64),
                publishedAt: '2026-07-12T12:30:00.000Z',
                source: 'declared_by_issuer',
                publisher: 'Synthetic issuer',
                rightsEvidenceId: 'synthetic-rights-1'
              }
            ],
            asOf: '2026-07-13T00:00:00.000Z'
          })
        );
      }
      return Promise.resolve(
        jsonResponse({
          id: 'synthetic-asset',
          name: 'Synthetic Asset',
          symbol: 'SYN',
          chainId: 31337,
          contractAddress: '0x0000000000000000000000000000000000000001',
          status: 'stale',
          facts: [
            {
              category: 'supply',
              label: 'Total supply',
              value: '1000000',
              source: 'observed_onchain',
              observedAt: '2026-07-13T00:05:00.000Z',
              reference: 'https://explorer.example/synthetic-asset'
            },
            {
              category: 'policy',
              label: 'Policy source',
              value: 'Not published',
              source: 'declared_by_issuer',
              observedAt: null,
              reference: null
            }
          ]
        })
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPage();

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Synthetic Asset' })
    ).toBeInTheDocument();
    const documentsRegion = screen.getByRole('region', {
      name: 'Public documents'
    });
    expect(
      within(documentsRegion).getByText('13 Jul 2026, 00:00 UTC')
    ).toHaveAttribute('datetime', '2026-07-13T00:00:00.000Z');
    expect(
      screen.getByRole('region', { name: 'Asset status' })
    ).toHaveTextContent(
      'Evidence is stale. Check each observation time before relying on it.'
    );
    expect(screen.getByText('13 Jul 2026, 00:05 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-13T00:05:00.000Z'
    );
    expect(
      screen.getByText('Observation time unavailable')
    ).toBeInTheDocument();
    expect(screen.getByText('12 Jul 2026, 12:30 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-12T12:30:00.000Z'
    );
    expect(screen.getByText('Policy source')).toBeInTheDocument();
    expect(screen.getByText('Not published')).toBeInTheDocument();
    expect(
      screen.getByRole('article', { name: 'warning Asset supply alert' })
    ).toHaveTextContent('Derived by PROJECT DINO');
    expect(
      screen.getByRole('article', { name: 'Transfer finalized event' })
    ).toHaveTextContent('Block 100 · Log 0');
    expect(screen.getByText('13 Jul 2026, 00:07 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-13T00:07:00.000Z'
    );
  });

  it.each(assetStatusCases)(
    'renders the %s asset qualification',
    async (status, explanation) => {
      const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = requestUrl(input);
        if (url.endsWith('/alerts')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-13T00:10:00.000Z' })
          );
        }
        if (url.endsWith('/history')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-13T00:09:00.000Z' })
          );
        }
        if (url.endsWith('/documents')) {
          return Promise.resolve(
            jsonResponse({
              data: [],
              asOf: '2026-07-13T00:00:00.000Z'
            })
          );
        }
        return Promise.resolve(
          jsonResponse({
            id: 'synthetic-asset',
            name: 'Synthetic Asset',
            symbol: 'SYN',
            chainId: 31337,
            contractAddress: '0x0000000000000000000000000000000000000001',
            status,
            facts: []
          })
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      renderPage();

      expect(
        await screen.findByRole('region', { name: 'Asset status' })
      ).toHaveTextContent(explanation);
    }
  );

  it('does not treat unavailable asset alerts as an empty result', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = requestUrl(input);
        if (url.endsWith('/alerts')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ error: 'alert_store_not_configured' }),
              {
                status: 503
              }
            )
          );
        }
        if (url.endsWith('/history')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-14T04:02:00.000Z' })
          );
        }
        if (url.endsWith('/documents')) {
          return Promise.resolve(
            jsonResponse({ data: [], asOf: '2026-07-14T04:00:00.000Z' })
          );
        }
        return Promise.resolve(
          jsonResponse({
            id: 'synthetic-asset',
            name: 'Synthetic Asset',
            symbol: 'SYN',
            chainId: 31337,
            contractAddress: '0x0000000000000000000000000000000000000001',
            status: 'unavailable',
            facts: []
          })
        );
      })
    );

    renderPage();

    expect(
      await screen.findByText(
        'Operational alerts are unavailable. Do not infer a clear state.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        'No open operational alerts were returned for this asset.'
      )
    ).not.toBeInTheDocument();
  });
});
