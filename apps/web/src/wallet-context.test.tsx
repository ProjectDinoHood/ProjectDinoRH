import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletProvider, useWallet } from './wallet-context.js';

const firstAddress = '0x0000000000000000000000000000000000000001';
const secondAddress = '0x0000000000000000000000000000000000000002';
const transactionHash = `0x${'a'.repeat(64)}`;
const blockHash = `0x${'b'.repeat(64)}`;
const canonicalTransaction = {
  from: firstAddress,
  to: secondAddress,
  data: '0x12345678',
  value: '0x0'
} as const;

type ProviderRequest = {
  method: string;
  params?: readonly unknown[] | Record<string, unknown>;
};

type Listener = (...arguments_: unknown[]) => void;

type RequestHandler = (request: ProviderRequest) => Promise<unknown>;

class FakeProvider {
  readonly listeners = new Map<string, Set<Listener>>();

  readonly request: ReturnType<typeof vi.fn<RequestHandler>>;

  readonly on = vi.fn((event: string, listener: Listener) => {
    const listeners = this.listeners.get(event) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(event, listeners);
  });

  readonly removeListener = vi.fn((event: string, listener: Listener) => {
    this.listeners.get(event)?.delete(listener);
  });

  constructor(handler: RequestHandler) {
    this.request = vi.fn(handler);
  }

  emit(event: string, value: unknown) {
    for (const listener of this.listeners.get(event) ?? []) listener(value);
  }

  listenerCount(event: string) {
    return this.listeners.get(event)?.size ?? 0;
  }

  requestedMethods() {
    return this.request.mock.calls.map(([request]) => request.method);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function passiveProvider(accounts: unknown = [], chainId: unknown = '0x1') {
  return new FakeProvider(({ method }) => {
    if (method === 'eth_accounts') return Promise.resolve(accounts);
    if (method === 'eth_chainId') return Promise.resolve(chainId);
    return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
  });
}

function WalletHarness() {
  const wallet = useWallet();
  return (
    <div>
      <output aria-label="installed">{String(wallet.installed)}</output>
      <output aria-label="address">{wallet.address ?? 'none'}</output>
      <output aria-label="chain">{wallet.chainId ?? 'none'}</output>
      <output aria-label="connecting">{String(wallet.connecting)}</output>
      <output aria-label="error">{wallet.error ?? 'none'}</output>
      <button onClick={() => void wallet.connect()} type="button">
        Connect
      </button>
      <button onClick={wallet.disconnect} type="button">
        Disconnect
      </button>
      <button onClick={() => void wallet.switchChain(4663)} type="button">
        Switch chain
      </button>
    </div>
  );
}

function renderWallet() {
  return render(
    <WalletProvider>
      <WalletHarness />
    </WalletProvider>
  );
}

function EconomicWalletHarness() {
  const wallet = useWallet();
  return (
    <div>
      <button
        onClick={() => {
          void Promise.all([
            wallet.estimateGas(canonicalTransaction),
            wallet.getFeeInputs(),
            wallet.getBalance(firstAddress),
            wallet.getTokenBalance(secondAddress, firstAddress)
          ]).then(([gas, fee, balance, tokenBalance]) => {
            document.querySelector('output')!.textContent = JSON.stringify({
              gas,
              fee,
              balance,
              tokenBalance
            });
          });
        }}
        type="button"
      >
        Preflight
      </button>
      <button
        onClick={() => {
          void wallet.sendTransaction(canonicalTransaction).then((hash) => {
            document.querySelector('output')!.textContent = hash;
          });
        }}
        type="button"
      >
        Send exact transaction
      </button>
      <output aria-label="result" />
    </div>
  );
}

function BlockReferenceHarness() {
  const wallet = useWallet();
  return (
    <div>
      <button
        onClick={() => {
          void wallet.getBlockReference().then((reference) => {
            document.querySelector('output')!.textContent =
              JSON.stringify(reference);
          });
        }}
        type="button"
      >
        Read block reference
      </button>
      <output aria-label="result" />
    </div>
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.ethereum;
});

describe('wallet context', () => {
  it('reports no provider and returns a safe error from a user-invoked connect', () => {
    renderWallet();

    expect(screen.getByLabelText('installed')).toHaveTextContent('false');
    expect(screen.getByLabelText('address')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    expect(screen.getByLabelText('error')).toHaveTextContent(
      'No injected EVM wallet was detected.'
    );
    expect(screen.getByLabelText('connecting')).toHaveTextContent('false');
  });

  it('passively loads a valid session with only the two read-only RPC methods', async () => {
    const provider = passiveProvider([firstAddress], '0x1237');
    window.ethereum = provider;

    renderWallet();

    await waitFor(() => {
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress);
      expect(screen.getByLabelText('chain')).toHaveTextContent('4663');
    });
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId'
    ]);
    expect(provider.requestedMethods()).not.toContain('eth_requestAccounts');
  });

  it('asks the connected wallet to switch chains', async () => {
    let currentChainId = '0x1';
    const provider = new FakeProvider(({ method, params }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_chainId') return Promise.resolve(currentChainId);
      if (method === 'wallet_switchEthereumChain') {
        expect(params).toEqual([{ chainId: '0x1237' }]);
        currentChainId = '0x1237';
        return Promise.resolve(null);
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;

    renderWallet();
    await waitFor(() =>
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress)
    );

    fireEvent.click(screen.getByRole('button', { name: 'Switch chain' }));

    await waitFor(() =>
      expect(screen.getByLabelText('chain')).toHaveTextContent('4663')
    );
  });

  it('discovers a provider from the late-injection event', async () => {
    renderWallet();
    const provider = passiveProvider([firstAddress], '0x1');

    window.ethereum = provider;
    fireEvent(window, new Event('ethereum#initialized'));

    await waitFor(() => {
      expect(screen.getByLabelText('installed')).toHaveTextContent('true');
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress);
    });
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId'
    ]);
  });

  it('discovers a silently injected provider on the delayed check', async () => {
    vi.useFakeTimers();
    renderWallet();
    const provider = passiveProvider([firstAddress], '0x1');
    window.ethereum = provider;

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(screen.getByLabelText('installed')).toHaveTextContent('true');
    expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress);
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId'
    ]);
  });

  it('rejects malformed passive account and chain results', async () => {
    const provider = passiveProvider({ account: firstAddress }, '1');
    window.ethereum = provider;

    renderWallet();

    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText('address')).toHaveTextContent('none');
    expect(screen.getByLabelText('chain')).toHaveTextContent('none');
  });

  it('keeps independently valid passive results when the other RPC fails', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_chainId') {
        return Promise.reject(new Error('private provider detail'));
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;

    renderWallet();

    await waitFor(() =>
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress)
    );
    expect(screen.getByLabelText('chain')).toHaveTextContent('none');
    expect(screen.getByLabelText('error')).toHaveTextContent('none');
  });

  it('requests account access only after connect and accepts a valid result', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_requestAccounts') {
        return Promise.resolve([firstAddress]);
      }
      if (method === 'eth_chainId') return Promise.resolve('0x1237');
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    renderWallet();

    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));
    expect(provider.requestedMethods()).not.toContain('eth_requestAccounts');

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() => {
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress);
      expect(screen.getByLabelText('chain')).toHaveTextContent('4663');
      expect(screen.getByLabelText('connecting')).toHaveTextContent('false');
    });
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId',
      'eth_requestAccounts',
      'eth_chainId'
    ]);
  });

  it('maps rejected and malformed connections to safe user-facing errors', async () => {
    const rejectedProvider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_chainId') return Promise.resolve('0x1');
      if (method === 'eth_requestAccounts') {
        return Promise.reject(
          Object.assign(new Error('private extension detail must not escape'), {
            code: 4001
          })
        );
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = rejectedProvider;
    const view = renderWallet();

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByLabelText('error')).toHaveTextContent(
        'Wallet connection was declined.'
      )
    );
    expect(screen.getByLabelText('error')).not.toHaveTextContent(
      'private extension detail'
    );

    view.unmount();
    const malformedProvider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_chainId') return Promise.resolve('0x1');
      if (method === 'eth_requestAccounts') return Promise.resolve(['bad']);
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = malformedProvider;
    renderWallet();

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByLabelText('error')).toHaveTextContent(
        'The wallet returned no valid account.'
      )
    );
  });

  it('does not expose unexpected provider error details', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_chainId') return Promise.resolve('0x1');
      if (method === 'eth_requestAccounts') {
        return Promise.reject(
          new Error('extension origin and internal state must stay private')
        );
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    renderWallet();

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() =>
      expect(screen.getByLabelText('error')).toHaveTextContent(
        'Unable to connect to the wallet.'
      )
    );
    expect(screen.getByLabelText('error')).not.toHaveTextContent(
      'extension origin'
    );
  });

  it('reacts to valid and invalid account and chain changes', async () => {
    const provider = passiveProvider([firstAddress], '0x1');
    window.ethereum = provider;
    renderWallet();
    await waitFor(() =>
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress)
    );

    act(() => {
      provider.emit('accountsChanged', [secondAddress]);
      provider.emit('chainChanged', '0x2');
    });
    expect(screen.getByLabelText('address')).toHaveTextContent(secondAddress);
    expect(screen.getByLabelText('chain')).toHaveTextContent('2');

    act(() => {
      provider.emit('accountsChanged', { account: firstAddress });
      provider.emit('chainChanged', 'not-a-chain');
    });
    expect(screen.getByLabelText('address')).toHaveTextContent('none');
    expect(screen.getByLabelText('chain')).toHaveTextContent('none');
  });

  it('keeps a local disconnect cleared until the next explicit connect', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_requestAccounts') {
        return Promise.resolve([secondAddress]);
      }
      if (method === 'eth_chainId') return Promise.resolve('0x2');
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    renderWallet();
    await waitFor(() =>
      expect(screen.getByLabelText('address')).toHaveTextContent(firstAddress)
    );

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    act(() => {
      provider.emit('accountsChanged', [secondAddress]);
      provider.emit('chainChanged', '0x2');
    });
    expect(screen.getByLabelText('address')).toHaveTextContent('none');
    expect(screen.getByLabelText('chain')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByLabelText('address')).toHaveTextContent(secondAddress)
    );
    expect(screen.getByLabelText('chain')).toHaveTextContent('2');
  });

  it('replaces providers, cleans old listeners, and ignores stale sync results', async () => {
    const oldAccounts = deferred<unknown>();
    const oldChain = deferred<unknown>();
    const oldProvider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return oldAccounts.promise;
      if (method === 'eth_chainId') return oldChain.promise;
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    const newProvider = passiveProvider([secondAddress], '0x2');
    window.ethereum = oldProvider;
    renderWallet();
    await waitFor(() => expect(oldProvider.request).toHaveBeenCalledTimes(2));

    window.ethereum = newProvider;
    fireEvent(window, new Event('ethereum#initialized'));

    await waitFor(() => {
      expect(screen.getByLabelText('address')).toHaveTextContent(secondAddress);
      expect(screen.getByLabelText('chain')).toHaveTextContent('2');
    });
    expect(oldProvider.listenerCount('accountsChanged')).toBe(0);
    expect(oldProvider.listenerCount('chainChanged')).toBe(0);

    await act(async () => {
      oldAccounts.resolve([firstAddress]);
      oldChain.resolve('0x1');
      await oldAccounts.promise;
      await oldChain.promise;
    });
    expect(screen.getByLabelText('address')).toHaveTextContent(secondAddress);
    expect(screen.getByLabelText('chain')).toHaveTextContent('2');
  });

  it('cancels an in-flight connection on local disconnect', async () => {
    const requestedAccounts = deferred<unknown>();
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_requestAccounts') return requestedAccounts.promise;
      if (method === 'eth_chainId') return Promise.resolve('0x1');
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    renderWallet();

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByLabelText('connecting')).toHaveTextContent('true')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));

    await act(async () => {
      requestedAccounts.resolve([firstAddress]);
      await requestedAccounts.promise;
    });
    expect(screen.getByLabelText('address')).toHaveTextContent('none');
    expect(screen.getByLabelText('chain')).toHaveTextContent('none');
    expect(screen.getByLabelText('connecting')).toHaveTextContent('false');
    expect(screen.getByLabelText('error')).toHaveTextContent('none');
  });

  it('cleans listeners and suppresses pending work after unmount', async () => {
    const accounts = deferred<unknown>();
    const chain = deferred<unknown>();
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return accounts.promise;
      if (method === 'eth_chainId') return chain.promise;
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    const view = renderWallet();
    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));

    view.unmount();
    expect(provider.listenerCount('accountsChanged')).toBe(0);
    expect(provider.listenerCount('chainChanged')).toBe(0);
    expect(provider.removeListener).toHaveBeenCalledTimes(2);

    await act(async () => {
      accounts.resolve([firstAddress]);
      chain.resolve('0x1');
      await accounts.promise;
      await chain.promise;
    });
  });

  it('suppresses an in-flight connection result after unmount', async () => {
    const requestedAccounts = deferred<unknown>();
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([]);
      if (method === 'eth_requestAccounts') return requestedAccounts.promise;
      if (method === 'eth_chainId') return Promise.resolve('0x1');
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    const view = renderWallet();
    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(screen.getByLabelText('connecting')).toHaveTextContent('true')
    );
    view.unmount();

    await act(async () => {
      requestedAccounts.resolve([firstAddress]);
      await requestedAccounts.promise;
    });
    expect(provider.listenerCount('accountsChanged')).toBe(0);
    expect(provider.listenerCount('chainChanged')).toBe(0);
  });

  it('exposes only bounded fee, balance, estimate, and exact-send economic RPC methods', async () => {
    const provider = new FakeProvider(({ method, params }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_chainId') return Promise.resolve('0xb626');
      if (method === 'eth_estimateGas') return Promise.resolve('0x5208');
      if (method === 'eth_getBlockByNumber') {
        return Promise.resolve({
          number: '0x64',
          hash: blockHash,
          baseFeePerGas: '0x3b9aca00'
        });
      }
      if (method === 'eth_maxPriorityFeePerGas') {
        return Promise.resolve('0x59682f00');
      }
      if (method === 'eth_getBalance') {
        return Promise.resolve('0xde0b6b3a7640000');
      }
      if (method === 'eth_call') {
        expect(params).toEqual([
          {
            to: secondAddress,
            data: `0x70a08231000000000000000000000000${firstAddress.slice(2)}`
          },
          'latest'
        ]);
        return Promise.resolve(`0x${'0'.repeat(63)}5`);
      }
      if (method === 'eth_sendTransaction') {
        expect(params).toEqual([canonicalTransaction]);
        return Promise.resolve(transactionHash);
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    render(
      <WalletProvider>
        <EconomicWalletHarness />
      </WalletProvider>
    );
    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Preflight' }));
    await waitFor(() =>
      expect(screen.getByLabelText('result')).toHaveTextContent('"gas":"21000"')
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      '"blockNumber":"100"'
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      '"baseFeePerGas":"1000000000"'
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      '"maxPriorityFeePerGas":"1500000000"'
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      '"balance":"1000000000000000000"'
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      '"tokenBalance":"5"'
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Send exact transaction' })
    );
    await waitFor(() =>
      expect(screen.getByLabelText('result')).toHaveTextContent(transactionHash)
    );
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId',
      'eth_estimateGas',
      'eth_getBlockByNumber',
      'eth_getBalance',
      'eth_call',
      'eth_maxPriorityFeePerGas',
      'eth_sendTransaction'
    ]);
  });

  it('reads an obligation block reference without requesting wallet fee methods', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_chainId') return Promise.resolve('0x1237');
      if (method === 'eth_getBlockByNumber') {
        return Promise.resolve({
          number: '0x64',
          hash: blockHash
        });
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    render(
      <WalletProvider>
        <BlockReferenceHarness />
      </WalletProvider>
    );
    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));

    fireEvent.click(
      screen.getByRole('button', { name: 'Read block reference' })
    );

    await waitFor(() =>
      expect(screen.getByLabelText('result')).toHaveTextContent(
        '"blockNumber":"100"'
      )
    );
    expect(screen.getByLabelText('result')).toHaveTextContent(
      `"blockHash":"${blockHash}"`
    );
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId',
      'eth_getBlockByNumber'
    ]);
  });

  it('falls back to gas price when MetaMask rejects the priority-fee method', async () => {
    const provider = new FakeProvider(({ method }) => {
      if (method === 'eth_accounts') return Promise.resolve([firstAddress]);
      if (method === 'eth_chainId') return Promise.resolve('0x1237');
      if (method === 'eth_estimateGas') return Promise.resolve('0x5208');
      if (method === 'eth_getBlockByNumber') {
        return Promise.resolve({
          number: '0x64',
          hash: blockHash,
          baseFeePerGas: '0x3b9aca00'
        });
      }
      if (method === 'eth_maxPriorityFeePerGas') {
        return Promise.reject(
          Object.assign(
            new Error('The method does not exist / is not available.'),
            { code: -32601 }
          )
        );
      }
      if (method === 'eth_gasPrice') return Promise.resolve('0x4190ab00');
      if (method === 'eth_getBalance') {
        return Promise.resolve('0xde0b6b3a7640000');
      }
      if (method === 'eth_call') {
        return Promise.resolve(`0x${'0'.repeat(63)}5`);
      }
      return Promise.reject(new Error(`Unexpected wallet method: ${method}`));
    });
    window.ethereum = provider;
    render(
      <WalletProvider>
        <EconomicWalletHarness />
      </WalletProvider>
    );
    await waitFor(() => expect(provider.request).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Preflight' }));

    await waitFor(() =>
      expect(screen.getByLabelText('result')).toHaveTextContent(
        '"maxPriorityFeePerGas":"100000000"'
      )
    );
    expect(provider.requestedMethods()).toEqual([
      'eth_accounts',
      'eth_chainId',
      'eth_estimateGas',
      'eth_getBlockByNumber',
      'eth_getBalance',
      'eth_call',
      'eth_maxPriorityFeePerGas',
      'eth_gasPrice'
    ]);
  });
});
