import { describe, expect, it } from 'vitest';
import {
  economicFlowReducer,
  initialEconomicFlowState
} from './economic-actions.js';

const wallet = '0x0000000000000000000000000000000000000001' as const;
const otherWallet = '0x0000000000000000000000000000000000000002' as const;

function readyForEligibility() {
  return [
    { type: 'wallet_changed', address: wallet, chainId: 46630 } as const,
    { type: 'asset_selected', assetId: 'asset:synthetic-stock:1' } as const,
    { type: 'amount_changed', exactInput: '1000' } as const
  ].reduce(economicFlowReducer, initialEconomicFlowState);
}

describe('Track B economic action state machine', () => {
  it('keeps all economic work unreachable on a wrong chain', () => {
    const state = economicFlowReducer(initialEconomicFlowState, {
      type: 'wallet_changed',
      address: wallet,
      chainId: 1
    });

    expect(state.phase).toBe('connected_wrong_chain');
    expect(state.canStartEligibility).toBe(false);
    expect(state.canSend).toBe(false);
  });

  it('accepts exactly one available Uniswap quote', () => {
    let state = readyForEligibility();
    expect(state.phase).toBe('asset_ready');
    expect(state.canStartEligibility).toBe(true);

    state = economicFlowReducer(state, {
      type: 'eligibility_resolved',
      eligibility: { status: 'eligible', eligibilityId: 'eligibility:1' }
    });
    state = economicFlowReducer(state, { type: 'quotes_requested' });
    state = economicFlowReducer(state, {
      type: 'quotes_resolved',
      quotes: [{ venueId: 'venue:uniswap:v3', status: 'available' }]
    });

    expect(state.phase).toBe('quotes_ready');
    expect(state.selectedVenueId).toBeNull();
    expect(state.canPrepare).toBe(false);

    state = economicFlowReducer(state, {
      type: 'venue_selected',
      venueId: 'venue:uniswap:v3'
    });
    expect(state.phase).toBe('venue_selected');
    expect(state.selectedVenueId).toBe('venue:uniswap:v3');
  });

  it('invalidates exact-amount eligibility on amount or wallet changes', () => {
    let state = readyForEligibility();
    state = economicFlowReducer(state, {
      type: 'eligibility_resolved',
      eligibility: { status: 'eligible', eligibilityId: 'eligibility:1' }
    });
    state = economicFlowReducer(state, {
      type: 'amount_changed',
      exactInput: '1100'
    });
    expect(state.phase).toBe('asset_ready');
    expect(state.eligibility).toBeNull();

    state = economicFlowReducer(state, {
      type: 'wallet_changed',
      address: otherWallet,
      chainId: 46630
    });
    expect(state.phase).toBe('connected_supported');
    expect(state.assetId).toBeNull();
    expect(state.exactInput).toBe('');
  });

  it('invalidates quotes but preserves exact-amount eligibility after quote-parameter edits', () => {
    let state = readyForEligibility();
    state = economicFlowReducer(state, {
      type: 'eligibility_resolved',
      eligibility: { status: 'eligible', eligibilityId: 'eligibility:1' }
    });
    state = economicFlowReducer(state, { type: 'quotes_requested' });
    state = economicFlowReducer(state, {
      type: 'quotes_resolved',
      quotes: [{ venueId: 'venue:uniswap:v3', status: 'available' }]
    });
    state = economicFlowReducer(state, { type: 'quote_parameters_changed' });

    expect(state.phase).toBe('eligible');
    expect(state.eligibility?.eligibilityId).toBe('eligibility:1');
    expect(state.quotes).toEqual([]);
  });

  it('allows send only after exact plan fee evidence and explicit review', () => {
    let state = readyForEligibility();
    state = economicFlowReducer(state, {
      type: 'eligibility_resolved',
      eligibility: { status: 'eligible', eligibilityId: 'eligibility:1' }
    });
    state = economicFlowReducer(state, { type: 'quotes_requested' });
    state = economicFlowReducer(state, {
      type: 'quotes_resolved',
      quotes: [{ venueId: 'venue:uniswap:v3', status: 'available' }]
    });
    state = economicFlowReducer(state, {
      type: 'venue_selected',
      venueId: 'venue:uniswap:v3'
    });
    state = economicFlowReducer(state, {
      type: 'preflight_resolved',
      preflight: { status: 'available' }
    });
    state = economicFlowReducer(state, {
      type: 'plan_prepared',
      plan: { planId: 'plan:1', steps: ['step:swap'] }
    });
    state = economicFlowReducer(state, {
      type: 'gas_resolved',
      gas: { status: 'ready' }
    });

    expect(state.phase).toBe('review');
    expect(state.canSend).toBe(false);
    state = economicFlowReducer(state, { type: 'review_confirmed' });
    expect(state.phase).toBe('ready_to_send');
    expect(state.canSend).toBe(true);
  });
});
