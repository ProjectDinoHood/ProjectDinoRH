import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Navbar } from './Navbar.js';
import { I18nProvider } from '../../i18n.js';

vi.mock('../shared/WalletModal.js', () => ({
  WalletModal: () => null
}));
vi.mock('../../hooks/useMetaMask', () => ({
  shortAddr: (address: string) => address,
  useMetaMask: () => ({
    address: null,
    walletId: null,
    connecting: false,
    connect: vi.fn(),
    disconnect: vi.fn()
  })
}));

const contractAddress = '0x9007703f8ec6Eb698A12B94833B45a0cF9369490';
const dexscreenerUrl =
  'https://dexscreener.com/robinhood/0x68deef87191404ca5bdab2cf320ab4e3f5f5536a';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('site navigation contract address', () => {
  it('copies the DINO contract address and opens its Dexscreener market', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: vi.fn(() => [])
    });

    render(
      <MemoryRouter>
        <Navbar />
      </MemoryRouter>
    );

    const contractLink = screen.getByRole('link', {
      name: 'Copy DINO contract address and open Dexscreener'
    });
    expect(contractLink).toHaveAttribute('href', dexscreenerUrl);
    expect(contractLink).toHaveAttribute('target', '_blank');

    fireEvent.click(contractLink);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(contractAddress);
    });
  });

  it('switches the homepage navigation to Simplified Chinese', () => {
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: vi.fn(() => [])
    });

    render(
      <I18nProvider>
        <MemoryRouter>
          <Navbar />
        </MemoryRouter>
      </I18nProvider>
    );

    fireEvent.click(
      screen.getAllByRole('button', {
        name: 'Switch site language to Simplified Chinese'
      })[0]
    );

    expect(screen.getAllByText('项目理念').length).toBeGreaterThan(0);
    expect(
      screen.getByRole('link', {
        name: '复制 DINO 合约地址并打开 Dexscreener'
      })
    ).toBeVisible();
    expect(document.documentElement).toHaveAttribute('lang', 'zh-CN');
  });
});
