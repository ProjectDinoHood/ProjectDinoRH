import { describe, expect, it } from 'vitest';
import {
  approvedAaplDefaultSlippageBps,
  approvedAaplTrackBPolicy
} from './approved-aapl-track-b.js';

describe('approved AAPL/USDG Track B policy', () => {
  it('binds one wallet-owned Uniswap V3 route with bounded user inputs', () => {
    expect(approvedAaplTrackBPolicy).toMatchObject({
      assetId:
        '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
      assetContract: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
      tokenIn: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      tokenOut: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
      minimumSlippageBps: 1,
      maximumSlippageBps: 100
    });
    expect(approvedAaplDefaultSlippageBps).toBe(50);
    expect(approvedAaplTrackBPolicy.approvedVenues).toEqual([
      expect.objectContaining({
        venueId: 'venue:uniswap:v3',
        adapterId: 'adapter:uniswap:v3:direct',
        router: '0xCaf681a66D020601342297493863E78C959E5cb2',
        spender: '0xCaf681a66D020601342297493863E78C959E5cb2',
        swapSelector: '0x5ae401dc'
      })
    ]);
  });

  it('contains no custody, signing, fee, relay, Permit2, or DINO router authority', () => {
    const policy = approvedAaplTrackBPolicy as unknown as Record<
      string,
      unknown
    >;
    for (const prohibited of [
      'custodian',
      'signer',
      'feeCollector',
      'relay',
      'permit2',
      'staking',
      'dinoRouter'
    ]) {
      expect(policy).not.toHaveProperty(prohibited);
    }
  });
});
