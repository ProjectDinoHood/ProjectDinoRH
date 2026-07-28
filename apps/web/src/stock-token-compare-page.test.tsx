import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StockTokenComparePage } from './stock-token-compare-page.js';

const officialList = vi.fn<(...input: unknown[]) => Promise<unknown>>();
const analyticsGet = vi.fn<(...input: unknown[]) => Promise<unknown>>();

vi.mock('./robinhood-runtime.js', () => ({
  robinhoodStockTokenClient: {
    list: (...input: unknown[]) => officialList(...input)
  }
}));

vi.mock('./uniswap-analytics-runtime.js', () => ({
  uniswapAnalyticsClient: {
    get: (...input: unknown[]) => analyticsGet(...input)
  }
}));

const symbols = ['AAPL', 'DELL', 'NVDA', 'TSLA', 'MSFT'] as const;
const assets = symbols.map((symbol, index) => ({
  assetId: `0x${String(index + 1).repeat(64)}`,
  chainId: 4663,
  contractAddress: `0x${String(index + 1).repeat(40)}`,
  name: `${symbol} Company • Robinhood Token`,
  symbol,
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: `https://example.com/${symbol.toLowerCase()}.png`,
  status: 'active' as const,
  tradingCapabilities: null,
  source: 'robinhood_official_feed' as const
}));

function analytics(assetId: string) {
  const index = assets.findIndex((asset) => asset.assetId === assetId);
  const asset = assets[index];
  const price = 100 + index * 25;
  return {
    assetId,
    chainId: 4663,
    symbol: asset.symbol,
    poolAddress: `0x${'a'.repeat(39)}${String(index)}`,
    stockTokenAddress: asset.contractAddress,
    usdGAddress: `0x${'b'.repeat(40)}`,
    feeTier: 10_000,
    indexedBlock: 18_402_110 + index,
    indexedBlockHash: `0x${'c'.repeat(64)}`,
    current: {
      stockTokenPriceUsdG: String(price + 2),
      activeLiquidityRaw: '1234',
      stockTokenLocked: '10',
      usdGLocked: '2102.5',
      cumulativeStockTokenVolume: '100',
      cumulativeUsdGVolume: '21025',
      transactionCount: 42
    },
    daily: [
      {
        periodStartUnix: 1_785_110_400,
        stockTokenPriceUsdG: String(price),
        stockTokenVolume: '2',
        usdGVolume: '418',
        swapCount: 2
      },
      {
        periodStartUnix: 1_785_196_800,
        stockTokenPriceUsdG: String(price + 2),
        stockTokenVolume: '3',
        usdGVolume: '630.75',
        swapCount: 3
      }
    ],
    asOf: '2026-07-24T10:00:00.000Z',
    source: 'dino_dual_rpc_index',
    hasIndexingErrors: false,
    schemaVersion: '1.0.0'
  };
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <StockTokenComparePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  officialList.mockResolvedValue({
    items: assets,
    total: assets.length,
    nextAfterAssetId: null,
    asOf: '2026-07-24T10:00:00.000Z',
    sourceUrl: 'https://api.robinhood.com/rhj/assets',
    schemaVersion: '1.0.0'
  });
  analyticsGet.mockImplementation((assetId: unknown) =>
    Promise.resolve(analytics(String(assetId)))
  );
});

afterEach(() => {
  cleanup();
  officialList.mockReset();
  analyticsGet.mockReset();
});

describe('Stock Token comparison page', () => {
  it('loads three assets and compares indexed analytics without a wallet', async () => {
    renderPage();

    expect(
      await screen.findByRole('button', { name: 'Remove AAPL' })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', {
        name: 'Open AAPL asset details'
      })
    ).toHaveAttribute(
      'href',
      `/dashboard/explorer?asset=${encodeURIComponent(assets[0].assetId)}`
    );
    expect(
      await screen.findByRole('img', {
        name: 'Normalized 30-day indexed price comparison'
      })
    ).toBeInTheDocument();
    expect(screen.getByText('30-day USDG volume')).toBeInTheDocument();
    expect(screen.getAllByText('1,048.75 USDG').length).toBeGreaterThan(0);
    expect(screen.getByText(/finalized historical observations/)).toBeVisible();
    expect(analyticsGet).toHaveBeenCalledTimes(3);
  });

  it('enforces the four-asset comparison limit', async () => {
    renderPage();

    const addTsla = await screen.findByRole('button', { name: 'Select TSLA' });
    fireEvent.click(addTsla);
    expect(
      await screen.findByRole('button', { name: 'Remove TSLA' })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Select MSFT' }));
    expect(
      screen.getByText('You can compare up to four assets at once.')
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Select MSFT' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('keeps errors scoped to an unavailable selected market', async () => {
    analyticsGet.mockImplementation((assetId: unknown) =>
      String(assetId) === assets[1].assetId
        ? Promise.reject(new Error('unavailable'))
        : Promise.resolve(analytics(String(assetId)))
    );
    renderPage();

    expect(await screen.findByText('No indexed pool data')).toBeInTheDocument();
    expect(screen.getAllByText('Unavailable').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('img', {
        name: 'Normalized 30-day indexed price comparison'
      })
    ).toBeInTheDocument();
  });
});
