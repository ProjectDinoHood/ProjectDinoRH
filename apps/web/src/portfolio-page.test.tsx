import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PortfolioPage } from './portfolio-page.js';

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/portfolio']}>
        <PortfolioPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('portfolio lookup', () => {
  it('rejects an invalid wallet address without sending it', () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(screen.getByLabelText('Wallet address'), {
      target: { value: 'not-an-address' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect address' }));

    expect(screen.getByRole('status')).toHaveTextContent(
      'Enter a valid EVM wallet address.'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('explains the fail-closed state when no network is configured', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'network_not_configured' }), {
        status: 503,
        headers: { 'content-type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(screen.getByLabelText('Wallet address'), {
      target: { value: '0x0000000000000000000000000000000000000001' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect address' }));

    expect(
      await screen.findByText(/No observation network is configured/)
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('distinguishes temporary holdings failure from missing configuration', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'holdings_unavailable' }), {
        status: 503,
        headers: { 'content-type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(screen.getByLabelText('Wallet address'), {
      target: { value: '0x0000000000000000000000000000000000000001' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect address' }));

    expect(
      await screen.findByText('Holdings are temporarily unavailable.')
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/No observation network is configured/)
    ).not.toBeInTheDocument();
    expect(screen.queryByText('SAMPLE')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders qualified synthetic holdings without a wallet signature', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          address: '0x0000000000000000000000000000000000000001',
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
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(screen.getByLabelText('Wallet address'), {
      target: { value: '0x0000000000000000000000000000000000000001' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect address' }));

    expect(await screen.findByText('SAMPLE')).toBeInTheDocument();
    expect(
      screen.getByText('0x0000000000000000000000000000000000000001')
    ).toBeInTheDocument();
    expect(screen.getByText('Synthetic EVM (31337)')).toBeInTheDocument();
    expect(screen.getByText('100', { exact: true })).toBeInTheDocument();
    expect(screen.getByText(`0x${'a'.repeat(64)}`)).toBeInTheDocument();
    expect(screen.getByText('agreed', { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Configured providers agree on the displayed observation.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Passed', { exact: true })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Configured observation checks passed for this response. This is not an ownership or approval determination.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('13 Jul 2026, 00:00 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-13T00:00:00.000Z'
    );
    expect(screen.getByText('Observed on-chain')).toBeInTheDocument();
    expect(screen.getByText('2.5')).toBeInTheDocument();
    expect(screen.getByText(/final at block 100/)).toBeInTheDocument();
  });

  it('rejects an invalid receipt hash without sending it', () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(screen.getByLabelText('Transaction hash'), {
      target: { value: 'not-a-hash' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inspect receipt' }));

    expect(screen.getByRole('status')).toHaveTextContent(
      'Enter a valid EVM transaction hash.'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
