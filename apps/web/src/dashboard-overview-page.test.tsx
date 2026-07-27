import type { NetworkStatus } from '@project-dino/contracts/public';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardOverviewPage } from './dashboard-overview-page.js';

const asset = {
  observationId: 'directory-observation:synthetic-stock-token:100',
  environment: 'testnet',
  chainId: 46630,
  registryId: 'registry:synthetic:1',
  registryEntryId: 'registry-entry:synthetic-stock-token',
  assetId: 'asset:synthetic-stock-token',
  contractAddress: '0x0000000000000000000000000000000000000001',
  codeHash: `0x${'4'.repeat(64)}`,
  name: 'Synthetic Stock Token',
  symbol: 'SST',
  decimals: 18,
  state: 'verified',
  reason: 'exact_provider_agreement',
  sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
  referenceBlock: '100',
  referenceHash: `0x${'2'.repeat(64)}`,
  observedAt: '2026-07-21T12:00:00.000Z',
  expiresAt: '2026-07-21T12:05:00.000Z',
  economicallyEligible: false,
  schemaVersion: '1.0.0'
} as const;

const catalog = {
  items: [asset],
  asOf: '2026-07-21T12:00:00.000Z'
};

const stockToken = {
  assetId: `0x${'1'.repeat(64)}`,
  chainId: 4663,
  contractAddress: '0x0000000000000000000000000000000000000002',
  name: 'Dell • Robinhood Token',
  symbol: 'DELL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/dell.png',
  status: 'active',
  tradingCapabilities: null,
  source: 'robinhood_official_feed'
} as const;

const stockTokenFeed = {
  items: [stockToken],
  total: 1,
  nextAfterAssetId: null,
  asOf: '2026-07-21T12:00:00.000Z',
  sourceUrl: 'https://api.robinhood.com/rhj/assets',
  schemaVersion: '1.0.0'
} as const;

const network: NetworkStatus = {
  networkName: 'Robinhood Chain',
  chainId: 4663,
  status: 'healthy',
  latestObservedBlock: 123,
  providerAgreement: 'agreed',
  accessEnabled: false,
  checkedAt: '2026-07-20T18:00:00.000Z'
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function renderPage() {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = requestUrl(input);
      if (url.includes('/api/directory/assets?'))
        return Promise.resolve(jsonResponse(catalog));
      if (url.includes('/api/robinhood/stock-tokens?')) {
        return Promise.resolve(jsonResponse(stockTokenFeed));
      }
      if (url.endsWith('/api/network/status')) {
        return Promise.resolve(jsonResponse(network));
      }
      if (url.endsWith('/api/alerts')) {
        return Promise.resolve(
          jsonResponse({ data: [], asOf: '2026-07-20T18:00:00.000Z' })
        );
      }
      return Promise.resolve(jsonResponse({ error: 'not_found' }, 404));
    })
  );

  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <DashboardOverviewPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('dashboard overview', () => {
  it('shows only backend-derived state and keeps transaction access disabled', async () => {
    renderPage();

    expect(
      await screen.findByText('Synthetic Stock Token')
    ).toBeInTheDocument();
    expect(screen.getByTestId('observed-contract-count')).toHaveTextContent(
      '1'
    );
    expect(screen.getByTestId('catalog-checks')).toHaveTextContent('1');
    expect(screen.getByTestId('network-state')).toHaveTextContent('Healthy');
    expect(screen.getByTestId('transaction-access')).toHaveTextContent(
      'Disabled'
    );
    expect(
      screen.getByRole('link', { name: /Synthetic Stock Token/ })
    ).toHaveAttribute(
      'href',
      '/dashboard/explorer?asset=asset%3Asynthetic-stock-token'
    );
    const stockTokenLinks = screen.getAllByRole('link', { name: /Dell/ });
    expect(stockTokenLinks).toHaveLength(2);
    stockTokenLinks.forEach((link) => {
      expect(link).toHaveAttribute(
        'href',
        `/dashboard/explorer?asset=${encodeURIComponent(stockToken.assetId)}`
      );
    });
    expect(screen.queryByText('48,213')).not.toBeInTheDocument();
    expect(screen.queryByText('1.28M')).not.toBeInTheDocument();
  });
});
