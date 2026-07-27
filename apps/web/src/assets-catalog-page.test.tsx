import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetsCatalogPage } from './assets-catalog-page.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('live Robinhood Stock Token catalog', () => {
  it('renders official feed results without claiming DEX eligibility', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              assetId: `0x${'1'.repeat(64)}`,
              chainId: 4663,
              contractAddress: `0x${'2'.repeat(40)}`,
              name: 'Apple • Robinhood Token',
              symbol: 'AAPL',
              currentMultiplier: '1.000000000000000000',
              pendingMultiplier: null,
              logoUrl: 'https://cdn.robinhood.com/aapl.png',
              status: 'active',
              tradingCapabilities: null,
              source: 'robinhood_official_feed'
            }
          ],
          total: 96,
          nextAfterAssetId: null,
          asOf: '2026-07-22T12:00:00.000Z',
          sourceUrl: 'https://api.robinhood.com/rhj/assets',
          schemaVersion: '1.0.0'
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard/assets?q=AAPL']}>
          <AssetsCatalogPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(
      await screen.findByText('Apple • Robinhood Token')
    ).toBeInTheDocument();
    expect(screen.getByText('Official Robinhood feed')).toBeInTheDocument();
    expect(screen.getByText('Not evaluated')).toBeInTheDocument();
    expect(screen.getByText(/96 matching Stock Tokens/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/robinhood/stock-tokens?limit=24&status=all&query=AAPL',
      { headers: { accept: 'application/json' } }
    );
  });
});
