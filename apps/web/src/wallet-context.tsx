import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { encodeFunctionData, isAddress } from 'viem';

type ProviderRequest = {
  method: string;
  params?: readonly unknown[] | Record<string, unknown>;
};

type ProviderListener = (...arguments_: unknown[]) => void;

type EthereumProvider = {
  request: (request: ProviderRequest) => Promise<unknown>;
  on?: (event: string, listener: ProviderListener) => void;
  removeListener?: (event: string, listener: ProviderListener) => void;
};

export type CanonicalWalletTransaction = Readonly<{
  from: `0x${string}`;
  to: `0x${string}`;
  data: `0x${string}`;
  value: '0x0';
}>;

export type WalletBlockReference = Readonly<{
  blockNumber: string;
  blockHash: `0x${string}`;
}>;

export type WalletFeeInputs = Readonly<
  WalletBlockReference & {
    baseFeePerGas: string;
    maxPriorityFeePerGas: string;
  }
>;

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

type WalletContextValue = {
  address: `0x${string}` | null;
  chainId: number | null;
  connecting: boolean;
  installed: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  switchChain: (chainId: number) => Promise<void>;
  estimateGas: (transaction: CanonicalWalletTransaction) => Promise<string>;
  getBlockReference: () => Promise<WalletBlockReference>;
  getFeeInputs: () => Promise<WalletFeeInputs>;
  getBalance: (address: `0x${string}`) => Promise<string>;
  getTokenBalance: (token: string, address: `0x${string}`) => Promise<string>;
  sendTransaction: (
    transaction: CanonicalWalletTransaction
  ) => Promise<`0x${string}`>;
};

type ProviderBinding = {
  provider: EthereumProvider;
  handleAccounts: ProviderListener;
  handleChain: ProviderListener;
};

const WalletContext = createContext<WalletContextValue | null>(null);
const erc20BalanceOfAbi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: 'balance', type: 'uint256' }]
  }
] as const;

function parseAddress(value: unknown): `0x${string}` | null {
  return typeof value === 'string' && isAddress(value) ? value : null;
}

function parseAccounts(value: unknown): `0x${string}` | null {
  return Array.isArray(value) ? parseAddress(value[0]) : null;
}

function parseChainId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][\da-f]*)$/i.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseHexQuantity(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^0x(?:0|[1-9a-f][\da-f]*)$/i.test(value)) {
    throw new Error(`The wallet returned an invalid ${field}.`);
  }
  return BigInt(value).toString(10);
}

function parseHash(value: unknown, field: string): `0x${string}` {
  if (typeof value !== 'string' || !/^0x[\da-f]{64}$/i.test(value)) {
    throw new Error(`The wallet returned an invalid ${field}.`);
  }
  return value as `0x${string}`;
}

function parseUint256Word(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^0x[\da-f]{64}$/i.test(value)) {
    throw new Error(`The wallet returned an invalid ${field}.`);
  }
  return BigInt(value).toString(10);
}

function parseBlock(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The wallet returned invalid fee inputs.');
  }
  return value as Record<string, unknown>;
}

function parseBlockReference(value: unknown): WalletBlockReference {
  const block = parseBlock(value);
  return {
    blockNumber: parseHexQuantity(block.number, 'fee block number'),
    blockHash: parseHash(block.hash, 'fee block hash')
  };
}

function parseFeeBlock(
  value: unknown
): Omit<WalletFeeInputs, 'maxPriorityFeePerGas'> {
  const block = parseBlock(value);
  return {
    ...parseBlockReference(block),
    baseFeePerGas: parseHexQuantity(block.baseFeePerGas, 'base fee')
  };
}

function validateTransaction(
  transaction: CanonicalWalletTransaction,
  connectedAddress: `0x${string}`
) {
  if (
    !isAddress(transaction.from) ||
    transaction.from.toLowerCase() !== connectedAddress.toLowerCase() ||
    !isAddress(transaction.to) ||
    !/^0x(?:[\da-f]{2})*$/i.test(transaction.data) ||
    transaction.value !== '0x0'
  ) {
    throw new Error('The prepared transaction is invalid for this wallet.');
  }
}

function getInjectedProvider(): EthereumProvider | undefined {
  if (typeof window === 'undefined') return undefined;
  const provider = window.ethereum;
  return provider && typeof provider.request === 'function'
    ? provider
    : undefined;
}

function isUserRejectedRequest(cause: unknown) {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === 4001
  );
}

function isMethodNotFound(cause: unknown) {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    (cause.code === -32601 || cause.code === '-32601')
  );
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState(() =>
    Boolean(getInjectedProvider())
  );
  const mountedRef = useRef(false);
  const bindingRef = useRef<ProviderBinding | null>(null);
  const operationRef = useRef(0);
  const locallyDisconnectedRef = useRef(false);

  const detachProvider = useCallback(() => {
    const binding = bindingRef.current;
    if (!binding) return;
    binding.provider.removeListener?.(
      'accountsChanged',
      binding.handleAccounts
    );
    binding.provider.removeListener?.('chainChanged', binding.handleChain);
    bindingRef.current = null;
  }, []);

  const bindProvider = useCallback(
    (provider: EthereumProvider | undefined) => {
      if (bindingRef.current?.provider === provider) return false;

      detachProvider();
      operationRef.current += 1;
      locallyDisconnectedRef.current = false;

      if (!provider) {
        if (mountedRef.current) {
          setInstalled(false);
          setAddress(null);
          setChainId(null);
          setConnecting(false);
        }
        return true;
      }

      const binding: ProviderBinding = {
        provider,
        handleAccounts: (accountsResult) => {
          if (
            !mountedRef.current ||
            bindingRef.current !== binding ||
            locallyDisconnectedRef.current
          ) {
            return;
          }
          setAddress(parseAccounts(accountsResult));
          setError(null);
        },
        handleChain: (chainResult) => {
          if (
            !mountedRef.current ||
            bindingRef.current !== binding ||
            locallyDisconnectedRef.current
          ) {
            return;
          }
          setChainId(parseChainId(chainResult));
          setError(null);
        }
      };
      bindingRef.current = binding;
      provider.on?.('accountsChanged', binding.handleAccounts);
      provider.on?.('chainChanged', binding.handleChain);

      if (mountedRef.current) {
        setInstalled(true);
        setAddress(null);
        setChainId(null);
        setConnecting(false);
        setError(null);
      }
      return true;
    },
    [detachProvider]
  );

  const syncPassiveSession = useCallback(
    async (provider: EthereumProvider, operation: number) => {
      const [accountsResult, chainResult] = await Promise.allSettled([
        provider.request({ method: 'eth_accounts' }),
        provider.request({ method: 'eth_chainId' })
      ]);
      if (
        !mountedRef.current ||
        bindingRef.current?.provider !== provider ||
        operationRef.current !== operation ||
        locallyDisconnectedRef.current
      ) {
        return;
      }

      setAddress(
        accountsResult.status === 'fulfilled'
          ? parseAccounts(accountsResult.value)
          : null
      );
      setChainId(
        chainResult.status === 'fulfilled'
          ? parseChainId(chainResult.value)
          : null
      );
    },
    []
  );

  const discoverProvider = useCallback(() => {
    const provider = getInjectedProvider();
    if (bindingRef.current?.provider === provider) return;

    bindProvider(provider);
    if (provider) {
      void syncPassiveSession(provider, operationRef.current);
    }
  }, [bindProvider, syncPassiveSession]);

  useEffect(() => {
    mountedRef.current = true;
    discoverProvider();

    window.addEventListener('ethereum#initialized', discoverProvider);
    const delayedDiscovery = window.setTimeout(discoverProvider, 500);

    return () => {
      mountedRef.current = false;
      operationRef.current += 1;
      window.clearTimeout(delayedDiscovery);
      window.removeEventListener('ethereum#initialized', discoverProvider);
      detachProvider();
    };
  }, [detachProvider, discoverProvider]);

  const connect = useCallback(async () => {
    const provider = getInjectedProvider();
    if (!provider) {
      bindProvider(undefined);
      operationRef.current += 1;
      locallyDisconnectedRef.current = true;
      setConnecting(false);
      setError('No injected EVM wallet was detected.');
      return;
    }

    bindProvider(provider);
    locallyDisconnectedRef.current = false;
    const operation = ++operationRef.current;
    setConnecting(true);
    setError(null);

    try {
      const [accountsResult, chainResult] = await Promise.all([
        provider.request({ method: 'eth_requestAccounts' }),
        provider.request({ method: 'eth_chainId' })
      ]);
      if (
        !mountedRef.current ||
        bindingRef.current?.provider !== provider ||
        operationRef.current !== operation ||
        locallyDisconnectedRef.current
      ) {
        return;
      }

      const nextAddress = parseAccounts(accountsResult);
      if (!nextAddress) {
        setAddress(null);
        setChainId(null);
        setError('The wallet returned no valid account.');
        return;
      }
      setAddress(nextAddress);
      setChainId(parseChainId(chainResult));
    } catch (cause) {
      if (
        mountedRef.current &&
        bindingRef.current?.provider === provider &&
        operationRef.current === operation &&
        !locallyDisconnectedRef.current
      ) {
        setError(
          isUserRejectedRequest(cause)
            ? 'Wallet connection was declined.'
            : 'Unable to connect to the wallet.'
        );
      }
    } finally {
      if (
        mountedRef.current &&
        bindingRef.current?.provider === provider &&
        operationRef.current === operation &&
        !locallyDisconnectedRef.current
      ) {
        setConnecting(false);
      }
    }
  }, [bindProvider]);

  const disconnect = useCallback(() => {
    locallyDisconnectedRef.current = true;
    operationRef.current += 1;
    setAddress(null);
    setChainId(null);
    setConnecting(false);
    setError(null);
  }, []);

  const requireBoundSession = useCallback(() => {
    const provider = bindingRef.current?.provider;
    if (
      !provider ||
      !address ||
      chainId === null ||
      locallyDisconnectedRef.current
    ) {
      throw new Error('Connect the wallet before continuing.');
    }
    return { address, provider };
  }, [address, chainId]);

  const switchChain = useCallback(
    async (requestedChainId: number) => {
      const session = requireBoundSession();
      if (!Number.isSafeInteger(requestedChainId) || requestedChainId <= 0) {
        throw new Error('The requested wallet network is invalid.');
      }
      try {
        await session.provider.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: `0x${requestedChainId.toString(16)}` }]
        });
        const chainResult = await session.provider.request({
          method: 'eth_chainId'
        });
        if (
          mountedRef.current &&
          bindingRef.current?.provider === session.provider &&
          !locallyDisconnectedRef.current
        ) {
          setChainId(parseChainId(chainResult));
        }
      } catch (cause) {
        throw new Error(
          isUserRejectedRequest(cause)
            ? 'Network switch was declined.'
            : 'The wallet could not switch networks.',
          { cause }
        );
      }
    },
    [requireBoundSession]
  );

  const estimateGas = useCallback(
    async (transaction: CanonicalWalletTransaction) => {
      const session = requireBoundSession();
      validateTransaction(transaction, session.address);
      try {
        const result = await session.provider.request({
          method: 'eth_estimateGas',
          params: [transaction]
        });
        return parseHexQuantity(result, 'gas estimate');
      } catch (cause) {
        if (
          cause instanceof Error &&
          cause.message.startsWith('The wallet returned')
        ) {
          throw cause;
        }
        throw new Error('The wallet could not estimate this transaction.', {
          cause
        });
      }
    },
    [requireBoundSession]
  );

  const getBlockReference = useCallback(async () => {
    const session = requireBoundSession();
    try {
      const blockResult = await session.provider.request({
        method: 'eth_getBlockByNumber',
        params: ['latest', false]
      });
      return parseBlockReference(blockResult);
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.message.startsWith('The wallet returned')
      ) {
        throw cause;
      }
      throw new Error(
        'The wallet could not provide a current block reference.',
        {
          cause
        }
      );
    }
  }, [requireBoundSession]);

  const getFeeInputs = useCallback(async () => {
    const session = requireBoundSession();
    try {
      const blockResult = await session.provider.request({
        method: 'eth_getBlockByNumber',
        params: ['latest', false]
      });
      const block = parseFeeBlock(blockResult);
      let priorityResult: unknown;
      try {
        priorityResult = await session.provider.request({
          method: 'eth_maxPriorityFeePerGas'
        });
      } catch (cause) {
        if (!isMethodNotFound(cause)) throw cause;
        const gasPriceResult = await session.provider.request({
          method: 'eth_gasPrice'
        });
        const gasPrice = BigInt(parseHexQuantity(gasPriceResult, 'gas price'));
        const baseFee = BigInt(block.baseFeePerGas);
        priorityResult =
          gasPrice > baseFee ? `0x${(gasPrice - baseFee).toString(16)}` : '0x0';
      }
      return {
        ...block,
        maxPriorityFeePerGas: parseHexQuantity(priorityResult, 'priority fee')
      };
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.message.startsWith('The wallet returned')
      ) {
        throw cause;
      }
      throw new Error('The wallet could not provide current fee inputs.', {
        cause
      });
    }
  }, [requireBoundSession]);

  const getBalance = useCallback(
    async (requestedAddress: `0x${string}`) => {
      const session = requireBoundSession();
      if (
        !isAddress(requestedAddress) ||
        requestedAddress.toLowerCase() !== session.address.toLowerCase()
      ) {
        throw new Error('The balance request is invalid for this wallet.');
      }
      try {
        const result = await session.provider.request({
          method: 'eth_getBalance',
          params: [requestedAddress, 'latest']
        });
        return parseHexQuantity(result, 'wallet balance');
      } catch (cause) {
        if (
          cause instanceof Error &&
          cause.message.startsWith('The wallet returned')
        ) {
          throw cause;
        }
        throw new Error('The wallet could not provide its balance.', {
          cause
        });
      }
    },
    [requireBoundSession]
  );

  const getTokenBalance = useCallback(
    async (token: string, requestedAddress: `0x${string}`): Promise<string> => {
      const session = requireBoundSession();
      if (
        !isAddress(token) ||
        !isAddress(requestedAddress) ||
        requestedAddress.toLowerCase() !== session.address.toLowerCase()
      ) {
        throw new Error(
          'The token balance request is invalid for this wallet.'
        );
      }
      const data = encodeFunctionData({
        abi: erc20BalanceOfAbi,
        functionName: 'balanceOf',
        args: [requestedAddress]
      });
      try {
        const result = await session.provider.request({
          method: 'eth_call',
          params: [{ to: token, data }, 'latest']
        });
        return parseUint256Word(result, 'token balance');
      } catch (cause) {
        if (
          cause instanceof Error &&
          cause.message.startsWith('The wallet returned')
        ) {
          throw cause;
        }
        throw new Error('The wallet could not provide its token balance.', {
          cause
        });
      }
    },
    [requireBoundSession]
  );

  const sendTransaction = useCallback(
    async (transaction: CanonicalWalletTransaction) => {
      const session = requireBoundSession();
      validateTransaction(transaction, session.address);
      try {
        const result = await session.provider.request({
          method: 'eth_sendTransaction',
          params: [transaction]
        });
        return parseHash(result, 'transaction hash');
      } catch (cause) {
        if (
          cause instanceof Error &&
          cause.message.startsWith('The wallet returned')
        ) {
          throw cause;
        }
        throw new Error(
          isUserRejectedRequest(cause)
            ? 'Transaction submission was declined.'
            : 'The wallet could not submit this transaction.',
          { cause }
        );
      }
    },
    [requireBoundSession]
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      address,
      chainId,
      connecting,
      installed,
      error,
      connect,
      disconnect,
      switchChain,
      estimateGas,
      getBlockReference,
      getFeeInputs,
      getBalance,
      getTokenBalance,
      sendTransaction
    }),
    [
      address,
      chainId,
      connecting,
      installed,
      error,
      connect,
      disconnect,
      switchChain,
      estimateGas,
      getBlockReference,
      getFeeInputs,
      getBalance,
      getTokenBalance,
      sendTransaction
    ]
  );

  return (
    <WalletContext.Provider value={value}>{children}</WalletContext.Provider>
  );
}

export function useWallet() {
  const wallet = useContext(WalletContext);
  if (!wallet) throw new Error('useWallet must be used inside WalletProvider.');
  return wallet;
}

export function shortAddress(address: string | null | undefined) {
  if (!address) return '';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
