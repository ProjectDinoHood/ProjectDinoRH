import { decodeFunctionResult, encodeFunctionData, keccak256 } from 'viem';

export type EvidenceCheckId = 'codeHash' | 'decimals' | 'symbol';

export type EvidenceCheckResult =
  | Readonly<{ status: 'match'; actual: string }>
  | Readonly<{ status: 'mismatch'; actual: string }>
  | Readonly<{ status: 'no_contract' }>
  | Readonly<{ status: 'wrong_chain'; walletChainId: number }>
  | Readonly<{ status: 'unavailable'; reason: string }>;

export type ReadProvider = Readonly<{
  request: (request: {
    method: string;
    params?: readonly unknown[];
  }) => Promise<unknown>;
}>;

const decimalsAbi = [
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: 'value', type: 'uint8' }]
  }
] as const;

const symbolAbi = [
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: 'value', type: 'string' }]
  }
] as const;

export function getReadProvider(): ReadProvider | undefined {
  const provider = (window as { ethereum?: ReadProvider }).ethereum;
  return provider && typeof provider.request === 'function'
    ? provider
    : undefined;
}

function isHexData(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[\da-f]*$/i.test(value);
}

async function readWalletChainId(provider: ReadProvider): Promise<number> {
  const raw = await provider.request({ method: 'eth_chainId' });
  if (typeof raw !== 'string' || !/^0x[\da-f]+$/i.test(raw)) {
    throw new Error('invalid_chain_id');
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed)) throw new Error('invalid_chain_id');
  return parsed;
}

async function guardChain(
  provider: ReadProvider,
  expectedChainId: number
): Promise<EvidenceCheckResult | null> {
  const walletChainId = await readWalletChainId(provider);
  return walletChainId === expectedChainId
    ? null
    : { status: 'wrong_chain', walletChainId };
}

export async function verifyContractCodeHash(
  provider: ReadProvider,
  contractAddress: string,
  claimedCodeHash: string,
  expectedChainId: number
): Promise<EvidenceCheckResult> {
  try {
    const chainMismatch = await guardChain(provider, expectedChainId);
    if (chainMismatch) return chainMismatch;
    const code = await provider.request({
      method: 'eth_getCode',
      params: [contractAddress, 'latest']
    });
    if (!isHexData(code)) return { status: 'unavailable', reason: 'rpc_error' };
    if (code === '0x') return { status: 'no_contract' };
    const actual = keccak256(code);
    return actual.toLowerCase() === claimedCodeHash.toLowerCase()
      ? { status: 'match', actual }
      : { status: 'mismatch', actual };
  } catch {
    return { status: 'unavailable', reason: 'rpc_error' };
  }
}

async function callContract(
  provider: ReadProvider,
  contractAddress: string,
  data: `0x${string}`
): Promise<`0x${string}` | null> {
  const result = await provider.request({
    method: 'eth_call',
    params: [{ to: contractAddress, data }, 'latest']
  });
  return isHexData(result) ? result : null;
}

export async function verifyErc20Decimals(
  provider: ReadProvider,
  contractAddress: string,
  claimedDecimals: number,
  expectedChainId: number
): Promise<EvidenceCheckResult> {
  try {
    const chainMismatch = await guardChain(provider, expectedChainId);
    if (chainMismatch) return chainMismatch;
    const returned = await callContract(
      provider,
      contractAddress,
      encodeFunctionData({ abi: decimalsAbi, functionName: 'decimals' })
    );
    if (returned === null || returned === '0x') {
      return { status: 'unavailable', reason: 'empty_response' };
    }
    const actual = decodeFunctionResult({
      abi: decimalsAbi,
      functionName: 'decimals',
      data: returned
    });
    return actual === claimedDecimals
      ? { status: 'match', actual: String(actual) }
      : { status: 'mismatch', actual: String(actual) };
  } catch {
    return { status: 'unavailable', reason: 'rpc_error' };
  }
}

export async function verifyErc20Symbol(
  provider: ReadProvider,
  contractAddress: string,
  claimedSymbol: string,
  expectedChainId: number
): Promise<EvidenceCheckResult> {
  try {
    const chainMismatch = await guardChain(provider, expectedChainId);
    if (chainMismatch) return chainMismatch;
    const returned = await callContract(
      provider,
      contractAddress,
      encodeFunctionData({ abi: symbolAbi, functionName: 'symbol' })
    );
    if (returned === null || returned === '0x') {
      return { status: 'unavailable', reason: 'empty_response' };
    }
    const actual = decodeFunctionResult({
      abi: symbolAbi,
      functionName: 'symbol',
      data: returned
    });
    return actual === claimedSymbol
      ? { status: 'match', actual }
      : { status: 'mismatch', actual };
  } catch {
    return { status: 'unavailable', reason: 'rpc_error' };
  }
}
