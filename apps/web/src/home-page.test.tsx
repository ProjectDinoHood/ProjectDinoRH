import type {
  AssetSummary,
  AssetsResponse,
  NetworkStatus
} from '@project-dino/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomePage } from './home-page.js';

const networkStatus: NetworkStatus = {
  networkName: null,
  chainId: null,
  status: 'unavailable',
  latestObservedBlock: null,
  providerAgreement: 'unknown',
  accessEnabled: false,
  checkedAt: '2026-07-14T02:30:00.000Z'
};

const configuredNetworkStatus: NetworkStatus = {
  networkName: 'Synthetic EVM',
  chainId: 31337,
  status: 'healthy',
  latestObservedBlock: 101,
  providerAgreement: 'agreed',
  accessEnabled: false,
  checkedAt: '2026-07-14T03:45:00.000Z'
};

const syntheticAsset: AssetSummary = {
  id: 'synthetic-asset',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  chainId: 31337,
  contractAddress: '0x0000000000000000000000000000000000000001',
  status: 'observed',
  facts: [
    {
      category: 'supply',
      label: 'Total supply',
      value: '1000000',
      source: 'observed_onchain',
      observedAt: '2026-07-14T02:00:00.000Z',
      reference: 'https://explorer.example/synthetic-asset'
    }
  ]
};

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function renderPage(
  catalog: AssetsResponse,
  networkResponse: NetworkStatus = networkStatus
) {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
    const url = requestUrl(input);
    return Promise.resolve(
      url.endsWith('/api/assets')
        ? jsonResponse(catalog)
        : jsonResponse(networkResponse)
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <HomePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('catalog observation qualification', () => {
  it('renders an unqualified empty catalog with semantic time', async () => {
    renderPage({
      data: [],
      asOf: '2026-07-14T02:30:00.000Z',
      qualified: false
    });

    const region = await screen.findByRole('region', {
      name: 'Catalog observation status'
    });
    expect(region).toHaveTextContent('Not passed');
    expect(region).toHaveTextContent(
      'Configured observation checks did not pass. Treat this response as unavailable or incomplete.'
    );
    expect(within(region).getByText('14 Jul 2026, 02:30 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T02:30:00.000Z'
    );
    const networkRegion = screen.getByRole('complementary', {
      name: 'Network status'
    });
    await within(networkRegion).findAllByText('Not configured');
    const networkField =
      within(networkRegion).getByText('Network').parentElement;
    const chainIdField =
      within(networkRegion).getByText('Chain ID').parentElement;
    expect(networkField).not.toBeNull();
    expect(chainIdField).not.toBeNull();
    expect(
      within(networkField!).getByText('Not configured')
    ).toBeInTheDocument();
    expect(
      within(chainIdField!).getByText('Not configured')
    ).toBeInTheDocument();
    expect(networkRegion).toHaveTextContent('unavailable');
    expect(within(networkRegion).getByText('Not observed')).toBeInTheDocument();
    expect(within(networkRegion).getByText('unknown')).toBeInTheDocument();
    expect(
      within(networkRegion).getByText('14 Jul 2026, 02:30 UTC')
    ).toHaveAttribute('datetime', '2026-07-14T02:30:00.000Z');
    expect(
      screen.getByText(
        'Transaction access is disabled. Provider agreement and observation qualification are reported separately.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'No network or asset manifest is configured. Observations remain unavailable until independent providers and an authorized asset manifest are configured.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/remain qualified until independent providers agree/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/\bapproved\b/i)).not.toBeInTheDocument();
  });

  it('renders a qualified synthetic catalog without approval meaning', async () => {
    renderPage(
      {
        data: [syntheticAsset],
        asOf: '2026-07-14T03:45:00.000Z',
        qualified: true
      },
      configuredNetworkStatus
    );

    const region = await screen.findByRole('region', {
      name: 'Catalog observation status'
    });
    expect(region).toHaveTextContent('Passed');
    expect(region).toHaveTextContent(
      'Configured observation checks passed for this response. This is not an ownership or approval determination.'
    );
    expect(within(region).getByText('14 Jul 2026, 03:45 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T03:45:00.000Z'
    );
    const networkRegion = screen.getByRole('complementary', {
      name: 'Network status'
    });
    expect(
      await within(networkRegion).findByText('healthy')
    ).toBeInTheDocument();
    expect(
      within(networkRegion).getByText('Synthetic EVM')
    ).toBeInTheDocument();
    expect(within(networkRegion).getByText('31337')).toBeInTheDocument();
    expect(within(networkRegion).getByText('agreed')).toBeInTheDocument();
    expect(within(networkRegion).getByText('101')).toBeInTheDocument();
    expect(
      within(networkRegion).getByText('14 Jul 2026, 03:45 UTC')
    ).toHaveAttribute('datetime', '2026-07-14T03:45:00.000Z');
    expect(
      within(networkRegion).getByText(
        'Transaction access is disabled. Provider agreement and observation qualification are reported separately.'
      )
    ).toBeInTheDocument();
    const assetLink = screen.getByRole('link', { name: /Synthetic Asset/ });
    expect(assetLink).toBeVisible();
    expect(
      within(assetLink).getByText('Observed on-chain')
    ).toBeInTheDocument();
    expect(region).not.toHaveTextContent(/\bApproved\b/);
  });
});
