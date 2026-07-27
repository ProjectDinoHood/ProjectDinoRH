import { describe, expect, it } from 'vitest';
import {
  createLocalSyntheticTrackBDexCalldataCodec,
  localSyntheticTrackBPolicy
} from './local-synthetic-track-b.js';

describe('local synthetic Track B contract', () => {
  it('round-trips bounded swap calldata for the Uniswap-only synthetic venue', () => {
    const arguments_ = {
      tokenIn: localSyntheticTrackBPolicy.tokenIn,
      tokenOut: localSyntheticTrackBPolicy.tokenOut,
      exactInput: '1000',
      minimumOutput: '2475',
      recipient: '0x0000000000000000000000000000000000000007',
      refundRecipient: '0x0000000000000000000000000000000000000007',
      deadline: '2026-07-21T17:10:00.000Z'
    } as const;

    for (const venue of localSyntheticTrackBPolicy.approvedVenues) {
      const codec = createLocalSyntheticTrackBDexCalldataCodec(venue.venueId);
      const data = codec.encode(arguments_);
      expect(data.startsWith(venue.swapSelector)).toBe(true);
      expect(codec.decode(data)).toEqual(arguments_);
    }
  });

  it('contains no custody, signer, fee collector, staking, or DINO router fields', () => {
    expect(localSyntheticTrackBPolicy).not.toHaveProperty('signer');
    expect(localSyntheticTrackBPolicy).not.toHaveProperty('feeCollector');
    expect(localSyntheticTrackBPolicy).not.toHaveProperty('staking');
    expect(localSyntheticTrackBPolicy).not.toHaveProperty('dinoRouter');
  });
});
