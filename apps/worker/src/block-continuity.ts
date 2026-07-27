import type { BlockHeaderEvidence } from './json-rpc-provider.js';

const blockHashPattern = /^0x[a-fA-F0-9]{64}$/;

export interface BlockAnchor {
  blockHash: string;
  blockNumber: bigint;
}

function validHash(value: string): boolean {
  return blockHashPattern.test(value);
}

export function validateBlockContinuity(
  anchor: BlockAnchor,
  headers: readonly BlockHeaderEvidence[]
): ReadonlyMap<bigint, string> {
  if (anchor.blockNumber < 0n || !validHash(anchor.blockHash)) {
    throw new Error('Block anchor is invalid.');
  }
  if (headers.length < 1) {
    throw new Error('Block header range is empty.');
  }

  const canonicalHashes = new Map<bigint, string>();
  let previousNumber = anchor.blockNumber;
  let previousHash = anchor.blockHash;
  for (const header of headers) {
    if (
      header.blockNumber !== previousNumber + 1n ||
      !validHash(header.blockHash) ||
      !validHash(header.parentHash) ||
      !Number.isFinite(header.checkedAt) ||
      header.checkedAt < 0
    ) {
      throw new Error('Block header range is invalid.');
    }
    if (header.parentHash.toLowerCase() !== previousHash.toLowerCase()) {
      throw new Error('Block parent hash breaks canonical continuity.');
    }
    canonicalHashes.set(header.blockNumber, header.blockHash);
    previousNumber = header.blockNumber;
    previousHash = header.blockHash;
  }
  return canonicalHashes;
}
