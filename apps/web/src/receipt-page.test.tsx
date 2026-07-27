import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReceiptPage } from './receipt-page.js';

const transactionHash = `0x${'a'.repeat(64)}`;

function renderPage(hash = transactionHash) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/receipts/${hash}`]}>
        <Routes>
          <Route path="/receipts/:transactionHash" element={<ReceiptPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('public receipt view', () => {
  it('rejects an invalid route hash without a request', () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    renderPage('not-a-hash');

    expect(
      screen.getByText(
        'The receipt URL does not contain a valid EVM transaction hash.'
      )
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      503,
      { error: 'network_not_configured' },
      'No observation network is configured for receipt lookup.'
    ],
    [
      503,
      { error: 'receipt_unavailable' },
      'The public receipt is temporarily unavailable.'
    ],
    [
      404,
      { error: 'receipt_not_found' },
      'No public receipt was found for this transaction hash.'
    ]
  ])(
    'qualifies HTTP %s %s without inventing receipt data',
    async (status, body, text) => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(new Response(JSON.stringify(body), { status }))
      );

      renderPage();

      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(
        screen.queryByRole('region', { name: 'Receipt details' })
      ).not.toBeInTheDocument();
    }
  );

  it('renders exact final deltas and unresolved record mismatch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            transactionHash,
            network: {
              name: 'Robinhood Chain',
              chainId: 4663,
              gasAsset: 'ETH'
            },
            status: 'final',
            blockNumber: '100',
            blockHash: `0x${'b'.repeat(64)}`,
            assetDeltas: [
              {
                assetId: 'asset:synthetic',
                contractAddress: '0x0000000000000000000000000000000000000001',
                walletAddress: '0x0000000000000000000000000000000000000002',
                amount: '1000000',
                decimals: 6
              }
            ],
            paymentDeltas: [
              {
                tokenAddress: '0x0000000000000000000000000000000000000003',
                walletAddress: '0x0000000000000000000000000000000000000002',
                amount: '-2500000',
                decimals: 6
              }
            ],
            policyReferenceId: 'policy:synthetic:1',
            recordStatus: 'mismatched',
            source: 'observed_onchain',
            observedAt: '2026-07-14T11:00:00.000Z'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      )
    );

    renderPage();

    const details = await screen.findByRole('region', {
      name: 'Receipt details'
    });
    expect(details).toHaveTextContent('final');
    expect(details).toHaveTextContent('Observed on-chain');
    expect(screen.getByText('1000000')).toBeInTheDocument();
    expect(screen.getByText('-2500000')).toBeInTheDocument();
    expect(screen.getAllByText('6')).toHaveLength(2);
    expect(
      screen.getByText(
        'The chain receipt and configured record source disagree. The mismatch remains unresolved.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('14 Jul 2026, 11:00 UTC')).toHaveAttribute(
      'datetime',
      '2026-07-14T11:00:00.000Z'
    );
    expect(screen.queryByText(/submit transaction/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/legal ownership/i)).toBeInTheDocument();
  });
});
