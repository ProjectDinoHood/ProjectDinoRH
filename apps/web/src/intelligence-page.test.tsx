import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntelligencePage } from './intelligence-page.js';

const assetId = `0x${'1'.repeat(64)}`;
const market = {
  items: [
    {
      assetId,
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
  total: 1,
  nextAfterAssetId: null,
  asOf: '2026-07-27T12:00:00.000Z',
  sourceUrl: 'https://api.robinhood.com/rhj/assets',
  schemaVersion: '1.0.0'
};

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DINO Intelligence page', () => {
  it('replaces starter questions with a thinking indicator while researching', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      if (requestUrl(input).includes('/robinhood/stock-tokens')) {
        return Promise.resolve(
          new Response(JSON.stringify(market), {
            status: 200,
            headers: { 'content-type': 'application/json' }
          })
        );
      }
      return new Promise<Response>(() => undefined);
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    render(
      <QueryClientProvider client={queryClient}>
        <IntelligencePage />
      </QueryClientProvider>
    );

    expect(
      await screen.findByText('Start with a research question')
    ).toBeInTheDocument();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Ask DINO Intelligence' }),
      { target: { value: 'What changed recently?' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Analyze token' }));

    expect(
      await screen.findByRole('status', {
        name: 'DINO Intelligence is thinking'
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Start with a research question')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('What changed recently for the underlying company?')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('What are the biggest risks and unknowns?')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        'How is the token different from the underlying stock?'
      )
    ).not.toBeInTheDocument();
  });

  it('researches a selected token and renders clickable evidence', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const body = url.includes('/robinhood/stock-tokens')
        ? market
        : {
            answer:
              'Observed facts\nApple published current company information.\n\nInterpretation\nThis does not establish token liquidity.',
            citations: [
              {
                title: 'Apple investor relations',
                url: 'https://investor.apple.com/'
              }
            ],
            asset: {
              assetId,
              chainId: 4663,
              contractAddress: `0x${'2'.repeat(40)}`,
              name: 'Apple • Robinhood Token',
              symbol: 'AAPL',
              status: 'active',
              source: 'robinhood_official_feed',
              asOf: '2026-07-27T12:00:00.000Z'
            },
            generatedAt: '2026-07-27T12:00:01.000Z',
            disclaimer: 'Research support only. Not financial advice.'
          };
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
        <IntelligencePage />
      </QueryClientProvider>
    );

    expect(
      await screen.findByRole('heading', { name: 'DINO Intelligence' })
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Select AAPL' })
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'AAPL logo' })).toHaveAttribute(
      'src',
      'https://logos.hunter.io/apple.com'
    );
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Ask DINO Intelligence' }),
      { target: { value: 'What are the main risks?' } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Analyze token' }));

    expect(
      await screen.findByText(/This does not establish token liquidity/)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Apple investor relations' })
    ).toHaveAttribute('href', 'https://investor.apple.com/');
    expect(
      screen.getByText('Research support only. Not financial advice.')
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([input]) =>
        requestUrl(input).includes('/api/intelligence/analyze')
      )
    ).toBe(true);
  });
});
