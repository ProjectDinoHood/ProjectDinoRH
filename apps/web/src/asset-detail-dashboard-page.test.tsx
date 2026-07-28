import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from './api.js';
import { AssetDetailDashboardPage } from './asset-detail-dashboard-page.js';

const list = vi.fn<(...input: unknown[]) => Promise<unknown>>();
const detail = vi.fn<(...input: unknown[]) => Promise<unknown>>();
const officialList = vi.fn<(...input: unknown[]) => Promise<unknown>>();
const networkStatus = vi.fn<(...input: unknown[]) => Promise<unknown>>();
const analyticsGet = vi.fn<(...input: unknown[]) => Promise<unknown>>();

vi.mock('./directory-runtime.js', () => ({
  directoryClient: {
    list: (...input: unknown[]) => list(...input),
    detail: (...input: unknown[]) => detail(...input)
  }
}));

vi.mock('./robinhood-runtime.js', () => ({
  robinhoodStockTokenClient: {
    list: (...input: unknown[]) => officialList(...input)
  }
}));

vi.mock('./public-monitoring-runtime.js', () => ({
  publicMonitoringClient: {
    networkStatus: (...input: unknown[]) => networkStatus(...input)
  }
}));

vi.mock('./uniswap-analytics-runtime.js', () => ({
  uniswapAnalyticsClient: {
    get: (...input: unknown[]) => analyticsGet(...input)
  }
}));

const observation = {
  observationId: 'obs-1',
  environment: 'testnet',
  chainId: 46_630,
  registryId: 'registry-1',
  registryEntryId: 'entry-1',
  assetId: 'asset-aapl',
  contractAddress: `0x${'a'.repeat(40)}`,
  codeHash: `0x${'1'.repeat(64)}`,
  name: 'Apple • Robinhood Token',
  symbol: 'AAPL',
  decimals: 18,
  sourceIds: ['source-alpha', 'source-beta'],
  referenceBlock: '18402117',
  referenceHash: `0x${'2'.repeat(64)}`,
  observedAt: '2026-07-24T10:00:00.000Z',
  expiresAt: '2100-01-01T00:00:00.000Z',
  economicallyEligible: false,
  schemaVersion: '1.0.0',
  state: 'verified',
  reason: 'exact_provider_agreement'
};

const feedAssetId = `0x${'1'.repeat(64)}`;
const stockToken = {
  assetId: feedAssetId,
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

const emptyFeedPage = {
  items: [],
  total: 0,
  nextAfterAssetId: null,
  asOf: '2026-07-24T10:00:00.000Z',
  sourceUrl: 'https://api.robinhood.com/rhj/assets',
  schemaVersion: '1.0.0'
};

function renderPage(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AssetDetailDashboardPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  networkStatus.mockResolvedValue({
    networkName: 'Robinhood Chain',
    chainId: 4663,
    status: 'healthy',
    latestObservedBlock: 18_402_117,
    providerAgreement: 'agreed',
    accessEnabled: false,
    checkedAt: '2026-07-24T10:00:00.000Z'
  });
  analyticsGet.mockResolvedValue({
    assetId: observation.assetId,
    chainId: 4663,
    symbol: 'AAPL',
    poolAddress: `0x${'3'.repeat(40)}`,
    stockTokenAddress: observation.contractAddress,
    usdGAddress: `0x${'4'.repeat(40)}`,
    feeTier: 10_000,
    indexedBlock: 18_402_110,
    indexedBlockHash: `0x${'5'.repeat(64)}`,
    current: {
      stockTokenPriceUsdG: '210.25',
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
        stockTokenPriceUsdG: '209',
        stockTokenVolume: '2',
        usdGVolume: '418',
        swapCount: 2
      },
      {
        periodStartUnix: 1_785_196_800,
        stockTokenPriceUsdG: '210.25',
        stockTokenVolume: '3',
        usdGVolume: '630.75',
        swapCount: 3
      }
    ],
    asOf: '2026-07-24T10:00:00.000Z',
    source: 'dino_dual_rpc_index',
    hasIndexingErrors: false,
    schemaVersion: '1.0.0'
  });
});

afterEach(() => {
  cleanup();
  list.mockReset();
  detail.mockReset();
  officialList.mockReset();
  networkStatus.mockReset();
  analyticsGet.mockReset();
  delete (window as { ethereum?: unknown }).ethereum;
});

describe('asset dossier page', () => {
  it('renders a token picker instead of a dead end when no asset is selected', async () => {
    list.mockResolvedValue({
      items: [observation],
      asOf: '2026-07-24T10:00:00.000Z'
    });

    renderPage('/dashboard/explorer');

    expect(
      await screen.findByRole('link', { name: 'Open AAPL dossier' })
    ).toHaveAttribute('href', '/dashboard/explorer?asset=asset-aapl');
    expect(detail).not.toHaveBeenCalled();
  });

  it('renders the dossier with ladder, attested evidence, and fail-closed verify controls', async () => {
    detail.mockResolvedValue(observation);
    officialList.mockResolvedValue(emptyFeedPage);

    renderPage('/dashboard/explorer?asset=asset-aapl');

    expect(
      await screen.findByRole('heading', { name: 'Apple' })
    ).toBeInTheDocument();
    expect(screen.getByText('1 · Directory evidence')).toBeInTheDocument();
    expect(
      screen.getByText('Official feed + contract match')
    ).toBeInTheDocument();
    expect(screen.getByText('Not granted')).toBeInTheDocument();
    expect(screen.getByText('Not determined here')).toBeInTheDocument();
    expect(screen.getByText('source-alpha')).toBeInTheDocument();
    expect(screen.getByText('Live re-checks')).toBeInTheDocument();
    expect(await screen.findByText('Indexed pool price')).toBeInTheDocument();
    expect(screen.getByText('210.25 USDG')).toBeInTheDocument();
    expect(screen.getByText('DAILY VWAP · USDG PER TOKEN')).toBeInTheDocument();
    expect(
      screen.getByText('DINO dual-RPC index · historical only')
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Independent RPC providers agree')
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Official feed, contract code, and token decimals match.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Re-check now' })
    ).toBeInTheDocument();

    const verifyAll = screen.getByRole('button', { name: 'Verify all' });
    expect(verifyAll).toBeDisabled();
    screen
      .getAllByRole('button', { name: 'Verify' })
      .forEach((button) => expect(button).toBeDisabled());
    expect(
      screen.getByText(/No injected wallet was detected/)
    ).toBeInTheDocument();
  });

  it('shows a live single-provider block without claiming independent agreement', async () => {
    detail.mockResolvedValue(observation);
    officialList.mockResolvedValue(emptyFeedPage);
    networkStatus.mockResolvedValue({
      networkName: 'Robinhood Chain',
      chainId: 4663,
      status: 'degraded',
      latestObservedBlock: 18_402_118,
      providerAgreement: 'unknown',
      accessEnabled: false,
      checkedAt: '2026-07-24T10:00:00.000Z'
    });

    renderPage('/dashboard/explorer?asset=asset-aapl');

    expect(
      await screen.findByText('Live RPC · no independent comparison')
    ).toBeInTheDocument();
    expect(screen.queryByText(/providers agree/i)).not.toBeInTheDocument();
  });

  it('keeps prior evidence visible and warns when a live re-check fails', async () => {
    detail
      .mockResolvedValueOnce(observation)
      .mockRejectedValueOnce(new Error('current validation failed'));
    officialList.mockResolvedValue(emptyFeedPage);

    renderPage('/dashboard/explorer?asset=asset-aapl');

    const recheck = await screen.findByRole('button', {
      name: 'Re-check now'
    });
    recheck.click();

    expect(
      await screen.findByText(
        'Current verification failed — prior evidence may be stale.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Apple' })).toBeInTheDocument();
  });

  it('verifies a claim through the injected wallet RPC and shows the outcome', async () => {
    detail.mockResolvedValue(observation);
    officialList.mockResolvedValue(emptyFeedPage);
    (window as { ethereum?: unknown }).ethereum = {
      request: ({ method }: { method: string }) => {
        if (method === 'eth_chainId') return Promise.resolve('0xb626');
        if (method === 'eth_getCode') return Promise.resolve('0x');
        return Promise.reject(new Error(`unexpected ${method}`));
      }
    };

    renderPage('/dashboard/explorer?asset=asset-aapl');

    const [codeHashVerify] = await screen.findAllByRole('button', {
      name: 'Verify'
    });
    expect(codeHashVerify).toBeEnabled();
    codeHashVerify.click();

    await waitFor(() =>
      expect(screen.getByText('No contract code')).toBeInTheDocument()
    );
  });

  it('shows official feed details when directory verification is absent', async () => {
    detail.mockRejectedValue(
      new ApiClientError('not_found', 'directory_detail')
    );
    officialList.mockResolvedValue({
      ...emptyFeedPage,
      items: [stockToken],
      total: 1
    });

    renderPage(`/dashboard/explorer?asset=${feedAssetId}`);

    expect(
      await screen.findByRole('heading', { name: stockToken.name })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/directory verification pending/i)
    ).toBeInTheDocument();
    expect(screen.getByText(stockToken.contractAddress)).toBeInTheDocument();
    expect(
      screen.getByText(/Feed listing alone does not prove/i)
    ).toBeInTheDocument();
  });

  it('fails closed when a token is in neither the directory nor the feed', async () => {
    detail.mockRejectedValue(
      new ApiClientError('not_found', 'directory_detail')
    );
    officialList.mockResolvedValue(emptyFeedPage);

    renderPage('/dashboard/explorer?asset=unknown-asset');

    expect(
      await screen.findByText(
        /not present in the official feed or the approved directory/
      )
    ).toBeInTheDocument();
  });
});
