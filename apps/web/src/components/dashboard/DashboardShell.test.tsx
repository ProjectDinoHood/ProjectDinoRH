import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletProvider } from '../../wallet-context.js';
import { DashboardShell } from './DashboardShell.js';

vi.mock('../shared/GlyphGrid.js', () => ({
  GlyphGrid: () => <div aria-hidden="true" />
}));

afterEach(() => {
  cleanup();
  delete window.ethereum;
  vi.unstubAllGlobals();
});

describe('ZIP-native dashboard shell', () => {
  it('connects without a signature and never presents a fake live network', async () => {
    const address = '0x0000000000000000000000000000000000000001';
    const request = vi.fn(({ method }: { method: string }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_chainId') return Promise.resolve('0xb636');
      if (method === 'eth_requestAccounts') return Promise.resolve([address]);
      return Promise.reject(new Error(`Prohibited method: ${method}`));
    });
    window.ethereum = { request };
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: 'not_configured' }), {
          status: 503,
          headers: { 'content-type': 'application/json' }
        })
      )
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    render(
      <QueryClientProvider client={queryClient}>
        <WalletProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <DashboardShell title="Overview">
              <p>Content</p>
            </DashboardShell>
          </MemoryRouter>
        </WalletProvider>
      </QueryClientProvider>
    );

    expect(
      screen.queryByText(/Robinhood Chain · live/i)
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /connect wallet/i }));
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith({ method: 'eth_requestAccounts' });
    });
    expect(request.mock.calls.map(([call]) => call.method)).toEqual(
      expect.arrayContaining([
        'eth_accounts',
        'eth_chainId',
        'eth_requestAccounts'
      ])
    );
    expect(request.mock.calls.map(([call]) => call.method)).not.toContain(
      'personal_sign'
    );
    const walletDialog = await screen.findByRole('dialog', {
      name: 'Wallet connected'
    });
    expect(walletDialog).toHaveClass('bg-[#f4f1e8]');
    expect(
      within(walletDialog).getByText('0x0000…0001', { exact: true })
    ).toBeVisible();
    expect(
      within(walletDialog).queryByText(address, { exact: true })
    ).not.toBeInTheDocument();
    expect(
      within(walletDialog).getByRole('button', { name: 'Copy address' })
    ).toBeVisible();
  });

  it('treats the mobile navigation as a labelled focus-trapped dialog', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(JSON.stringify({ error: 'not_configured' }), {
          status: 503,
          headers: { 'content-type': 'application/json' }
        })
      )
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });

    render(
      <QueryClientProvider client={queryClient}>
        <WalletProvider>
          <MemoryRouter initialEntries={['/dashboard']}>
            <DashboardShell title="Overview">
              <p>Content</p>
            </DashboardShell>
          </MemoryRouter>
        </WalletProvider>
      </QueryClientProvider>
    );

    const opener = screen.getByRole('button', { name: 'Open menu' });
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(opener).toHaveAttribute(
      'aria-controls',
      'dashboard-mobile-navigation'
    );

    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', {
      name: 'Dashboard navigation'
    });
    const close = screen.getByRole('button', { name: 'Close menu' });
    const last = within(dialog).getByRole('link', { name: 'Back to site' });

    expect(opener).toHaveAttribute('aria-expanded', 'true');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(close).toHaveFocus());

    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(close).toHaveFocus();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(opener).toHaveAttribute('aria-expanded', 'false');
    expect(opener).toHaveFocus();
  });
});
