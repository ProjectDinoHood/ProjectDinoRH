import { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../i18n';

// Minimal EIP-1193 provider surface we rely on.
type EthereumProvider = {
  isMetaMask?: boolean;
  isPhantom?: boolean;
  isCoinbaseWallet?: boolean;
  request: (args: {
    method: string;
    params?: unknown[] | object;
  }) => Promise<unknown>;
  on?: (event: string, cb: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, cb: (...args: unknown[]) => void) => void;
};

type WalletWindow = {
  ethereum?: EthereumProvider & { providers?: EthereumProvider[] };
  phantom?: { ethereum?: EthereumProvider };
  coinbaseWalletExtension?: EthereumProvider;
};

export type WalletId = 'metamask' | 'phantom' | 'coinbase';

export const WALLET_DOWNLOAD: Record<WalletId, string> = {
  metamask: 'https://metamask.io/download/',
  phantom: 'https://phantom.app/download',
  coinbase: 'https://www.coinbase.com/wallet/downloads'
};

function walletWindow(): WalletWindow | undefined {
  return typeof window !== 'undefined'
    ? (window as unknown as WalletWindow)
    : undefined;
}

function injectedProviders(): EthereumProvider[] {
  const eth = walletWindow()?.ethereum;
  if (!eth) return [];
  if (Array.isArray(eth.providers) && eth.providers.length)
    return eth.providers;
  return [eth];
}

/** Resolve the injected EIP-1193 provider for a specific wallet, if present. */
export function pickProvider(id: WalletId): EthereumProvider | null {
  const win = walletWindow();
  switch (id) {
    case 'metamask':
      return (
        injectedProviders().find(
          (p) => p.isMetaMask && !p.isPhantom && !p.isCoinbaseWallet
        ) ?? null
      );
    case 'coinbase':
      return (
        injectedProviders().find((p) => p.isCoinbaseWallet) ??
        win?.coinbaseWalletExtension ??
        null
      );
    case 'phantom':
      return (
        win?.phantom?.ethereum ??
        injectedProviders().find((p) => p.isPhantom) ??
        null
      );
    default:
      return null;
  }
}

export function isWalletInstalled(id: WalletId): boolean {
  return !!pickProvider(id);
}

const STORAGE_KEY = 'projectdino:wallet';

export interface WalletState {
  address: string | null;
  chainId: string | null;
  walletId: WalletId | null;
  connecting: boolean;
  error: string | null;
  installed: boolean;
}

export function useMetaMask() {
  const { locale, text } = useI18n();
  const [state, setState] = useState<WalletState>(() => {
    const cached =
      typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    const parsed = cached
      ? (JSON.parse(cached) as {
          address?: string;
          chainId?: string;
          walletId?: WalletId;
        })
      : {};
    return {
      address: parsed.address ?? null,
      chainId: parsed.chainId ?? null,
      walletId: parsed.walletId ?? null,
      connecting: false,
      error: null,
      installed: injectedProviders().length > 0
    };
  });

  const persist = (
    address: string | null,
    chainId: string | null,
    walletId: WalletId | null
  ) => {
    if (address)
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ address, chainId, walletId })
      );
    else localStorage.removeItem(STORAGE_KEY);
  };

  useEffect(() => {
    setState((current) =>
      current.error === null ? current : { ...current, error: null }
    );
  }, [locale]);

  const connect = useCallback(
    async (id: WalletId = 'metamask') => {
      const provider = pickProvider(id);
      if (!provider) {
        setState((s) => ({
          ...s,
          error: text('Wallet not detected', '未检测到钱包'),
          installed: injectedProviders().length > 0
        }));
        if (typeof window !== 'undefined')
          window.open(WALLET_DOWNLOAD[id], '_blank', 'noopener,noreferrer');
        return null;
      }
      setState((s) => ({ ...s, connecting: true, error: null }));
      try {
        const accounts = (await provider.request({
          method: 'eth_requestAccounts'
        })) as string[];
        const chainId = (await provider.request({
          method: 'eth_chainId'
        })) as string;
        const address = accounts?.[0] ?? null;
        setState({
          address,
          chainId,
          walletId: id,
          connecting: false,
          error: null,
          installed: true
        });
        persist(address, chainId, id);
        return address;
      } catch {
        setState((s) => ({
          ...s,
          connecting: false,
          error: text('Failed to connect', '钱包连接失败')
        }));
        return null;
      }
    },
    [text]
  );

  const signMessage = useCallback(
    async (message: string) => {
      const provider = pickProvider(state.walletId ?? 'metamask');
      if (!provider || !state.address) return null;
      try {
        const sig = (await provider.request({
          method: 'personal_sign',
          params: [message, state.address]
        })) as string;
        return sig;
      } catch {
        return null;
      }
    },
    [state.address, state.walletId]
  );

  const disconnect = useCallback(() => {
    setState((s) => ({
      ...s,
      address: null,
      chainId: null,
      walletId: null,
      error: null
    }));
    persist(null, null, null);
  }, []);

  useEffect(() => {
    const provider = state.walletId ? pickProvider(state.walletId) : null;
    if (!provider?.on) return;
    const handleAccounts = (...args: unknown[]) => {
      const accounts = args[0] as string[];
      const address = accounts?.[0] ?? null;
      setState((s) => ({ ...s, address }));
      persist(address, state.chainId, state.walletId);
    };
    const handleChain = (...args: unknown[]) => {
      const chainId = args[0] as string;
      setState((s) => ({ ...s, chainId }));
      persist(state.address, chainId, state.walletId);
    };
    provider.on('accountsChanged', handleAccounts);
    provider.on('chainChanged', handleChain);
    return () => {
      provider.removeListener?.('accountsChanged', handleAccounts);
      provider.removeListener?.('chainChanged', handleChain);
    };
  }, [state.address, state.chainId, state.walletId]);

  return { ...state, connect, disconnect, signMessage };
}

export function shortAddr(addr: string | null | undefined) {
  if (!addr) return '';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}
