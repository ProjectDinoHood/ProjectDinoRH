import type {
  AssetsResponse,
  NetworkStatus,
  RobinhoodStockTokenPage
} from '@project-dino/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletProvider } from './wallet-context.js';
import { TradePage } from './trade-page.js';
import { I18nProvider } from './i18n.js';

const catalog: AssetsResponse = {
  data: [],
  asOf: '2026-07-20T18:00:00.000Z',
  qualified: false
};

const network: NetworkStatus = {
  networkName: null,
  chainId: null,
  status: 'unavailable',
  latestObservedBlock: null,
  providerAgreement: 'unknown',
  accessEnabled: false,
  checkedAt: '2026-07-20T18:00:00.000Z'
};

const market: RobinhoodStockTokenPage = {
  items: [
    {
      assetId:
        '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
      chainId: 4663,
      contractAddress: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
      name: 'Apple • Robinhood Token',
      symbol: 'AAPL',
      currentMultiplier: '1.000000000000000000',
      pendingMultiplier: null,
      logoUrl:
        'https://cdn.robinhood.com/ncw_assets/logos/0xaf3d76f1834a1d425780943c99ea8a608f8a93f9.png',
      status: 'active',
      tradingCapabilities: {
        market: { whole: 'tradable', fractional: 'tradable' },
        extended: { whole: 'tradable', fractional: 'tradable' },
        overnight: { whole: 'tradable', fractional: 'tradable' }
      },
      source: 'robinhood_official_feed'
    },
    {
      assetId:
        '0x00000000000000000000000000000000307bb0113ca54f93adf80f4ff2bf681a',
      chainId: 4663,
      contractAddress: '0xe93237C50D904957Cf27E7B1133b510C669c2e74',
      name: 'Microsoft • Robinhood Token',
      symbol: 'MSFT',
      currentMultiplier: '1.000000000000000000',
      pendingMultiplier: null,
      logoUrl:
        'https://cdn.robinhood.com/ncw_assets/logos/0xe93237c50d904957cf27e7b1133b510c669c2e74.png',
      status: 'active',
      tradingCapabilities: {
        market: { whole: 'tradable', fractional: 'tradable' },
        extended: { whole: 'tradable', fractional: 'tradable' },
        overnight: { whole: 'tradable', fractional: 'tradable' }
      },
      source: 'robinhood_official_feed'
    }
  ],
  total: 2,
  nextAfterAssetId: null,
  asOf: '2026-07-20T18:00:00.000Z',
  sourceUrl: 'https://api.robinhood.com/rhj/assets',
  schemaVersion: '1.0.0'
};

function renderPage(locale: 'en' | 'zh-CN' = 'en') {
  localStorage.setItem('projectdino:locale', locale);
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const body = url.includes('/api/robinhood/stock-tokens')
      ? market
      : url.endsWith('/api/assets')
        ? catalog
        : network;
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
  });
  vi.stubGlobal('fetch', fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });

  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <I18nProvider>
          <WalletProvider>
            <TradePage />
          </WalletProvider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return fetchMock;
}

let storage: Record<string, string>;

beforeEach(() => {
  storage = {};
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage[key] ?? null,
    removeItem: (key: string) => {
      delete storage[key];
    },
    setItem: (key: string, value: string) => {
      storage[key] = value;
    }
  });
});

afterEach(() => {
  cleanup();
  localStorage.removeItem('projectdino:locale');
  vi.unstubAllGlobals();
});

describe('trade page', () => {
  it('renders the complete market launcher in Simplified Chinese', async () => {
    renderPage('zh-CN');

    expect(
      await screen.findByRole('heading', { name: '股票代币市场' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('searchbox', { name: '搜索股票代币' })
    ).toHaveAttribute('placeholder', '搜索公司、代码或合约地址');
    expect(
      await screen.findByRole('heading', { name: '购买 AAPL' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: '权限控制型流动性池' })
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('常规交易时段 · 盘前盘后时段 · 夜盘时段')
    ).toHaveLength(2);
  });

  it('renders a compact guided trade launcher beside the token market', async () => {
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'Stock token market' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('searchbox', { name: 'Search stock tokens' })
    ).toBeInTheDocument();
    const appleLogos = await screen.findAllByRole('img', {
      name: 'Apple logo'
    });
    expect(appleLogos[0]).toHaveAttribute(
      'src',
      'https://logos.hunter.io/apple.com'
    );
    expect(
      await screen.findByRole('heading', { name: 'Buy AAPL' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Permissioned Pools' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/wallet access is checked before every quote/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'No approved liquidity pool' })
    ).toBeDisabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Select MSFT' }));

    expect(
      screen.getByRole('heading', { name: 'Buy MSFT' })
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('No approved liquidity pool').length
    ).toBeGreaterThan(0);
  });

  it('fails closed when eligibility, quotes, and transaction preparation are absent', async () => {
    const fetchMock = renderPage();

    const action = await screen.findByRole('button', {
      name: 'No approved liquidity pool'
    });
    expect(action).toBeDisabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/best price/i)).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        requestPath(input).includes('quote')
      )
    ).toBe(false);
  });
});

function requestPath(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}
