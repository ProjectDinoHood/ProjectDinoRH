export const supportedEconomicChainId =
  import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live'
    ? (4663 as const)
    : (46_630 as const);

export type EconomicFlowPhase =
  | 'disconnected'
  | 'connected_wrong_chain'
  | 'connected_supported'
  | 'asset_ready'
  | 'eligibility_pending'
  | 'eligible'
  | 'quotes_pending'
  | 'quotes_unavailable'
  | 'quotes_ready'
  | 'venue_selected'
  | 'preflight_ready'
  | 'plan_prepared'
  | 'review'
  | 'ready_to_send'
  | 'wallet_prompted'
  | 'wallet_rejected'
  | 'submission_unknown'
  | 'submitted'
  | 'pending_finality'
  | 'final'
  | 'failed'
  | 'replaced'
  | 'dropped_cancelled'
  | 'orphaned';

type EligibilityArtifact = Readonly<{
  status: 'eligible';
  eligibilityId: string;
}>;

type QuoteArtifact = Readonly<{
  venueId: string;
  status: 'available' | 'unavailable';
}>;

type PreflightArtifact = Readonly<{ status: 'available' }>;
type PlanArtifact = Readonly<{ planId: string; steps: readonly string[] }>;
type GasArtifact = Readonly<{ status: 'ready' }>;

export type EconomicFlowState = Readonly<{
  phase: EconomicFlowPhase;
  address: `0x${string}` | null;
  chainId: number | null;
  assetId: string | null;
  exactInput: string;
  eligibility: EligibilityArtifact | null;
  quotes: readonly QuoteArtifact[];
  selectedVenueId: string | null;
  preflight: PreflightArtifact | null;
  plan: PlanArtifact | null;
  gas: GasArtifact | null;
  transactionHash: `0x${string}` | null;
  canStartEligibility: boolean;
  canPrepare: boolean;
  canSend: boolean;
}>;

export type EconomicFlowEvent =
  | Readonly<{
      type: 'wallet_changed';
      address: `0x${string}` | null;
      chainId: number | null;
    }>
  | Readonly<{ type: 'asset_selected'; assetId: string }>
  | Readonly<{ type: 'amount_changed'; exactInput: string }>
  | Readonly<{ type: 'eligibility_requested' }>
  | Readonly<{
      type: 'eligibility_resolved';
      eligibility: EligibilityArtifact;
    }>
  | Readonly<{ type: 'quotes_requested' }>
  | Readonly<{ type: 'quote_parameters_changed' }>
  | Readonly<{ type: 'quotes_resolved'; quotes: readonly QuoteArtifact[] }>
  | Readonly<{ type: 'venue_selected'; venueId: string }>
  | Readonly<{
      type: 'preflight_resolved';
      preflight: PreflightArtifact;
    }>
  | Readonly<{ type: 'plan_prepared'; plan: PlanArtifact }>
  | Readonly<{ type: 'gas_resolved'; gas: GasArtifact }>
  | Readonly<{ type: 'review_confirmed' }>
  | Readonly<{ type: 'wallet_prompted' }>
  | Readonly<{ type: 'wallet_rejected' }>
  | Readonly<{ type: 'submission_unknown' }>
  | Readonly<{
      type: 'transaction_submitted';
      transactionHash: `0x${string}`;
    }>
  | Readonly<{
      type: 'receipt_resolved';
      status:
        | 'pending_finality'
        | 'final'
        | 'failed'
        | 'replaced'
        | 'dropped_cancelled'
        | 'orphaned';
    }>
  | Readonly<{ type: 'next_step_ready' }>;

function isCanonicalPositiveDecimal(value: string) {
  return /^(?:[1-9]\d*)$/.test(value);
}

function withCapabilities(
  state: Omit<
    EconomicFlowState,
    'canStartEligibility' | 'canPrepare' | 'canSend'
  >
): EconomicFlowState {
  return Object.freeze({
    ...state,
    canStartEligibility: state.phase === 'asset_ready',
    canPrepare: state.phase === 'preflight_ready',
    canSend: state.phase === 'ready_to_send'
  });
}

const emptyArtifacts = {
  eligibility: null,
  quotes: [],
  selectedVenueId: null,
  preflight: null,
  plan: null,
  gas: null,
  transactionHash: null
} as const;

export const initialEconomicFlowState: EconomicFlowState = withCapabilities({
  phase: 'disconnected',
  address: null,
  chainId: null,
  assetId: null,
  exactInput: '',
  ...emptyArtifacts
});

function supportedBase(
  address: `0x${string}`,
  chainId: number
): EconomicFlowState {
  return withCapabilities({
    phase: 'connected_supported',
    address,
    chainId,
    assetId: null,
    exactInput: '',
    ...emptyArtifacts
  });
}

export function economicFlowReducer(
  state: EconomicFlowState,
  event: EconomicFlowEvent
): EconomicFlowState {
  if (event.type === 'wallet_changed') {
    if (event.address === null || event.chainId === null) {
      return initialEconomicFlowState;
    }
    if (event.chainId !== supportedEconomicChainId) {
      return withCapabilities({
        phase: 'connected_wrong_chain',
        address: event.address,
        chainId: event.chainId,
        assetId: null,
        exactInput: '',
        ...emptyArtifacts
      });
    }
    if (
      state.address?.toLowerCase() === event.address.toLowerCase() &&
      state.chainId === event.chainId
    ) {
      return state;
    }
    return supportedBase(event.address, event.chainId);
  }

  if (event.type === 'asset_selected') {
    if (
      state.phase === 'disconnected' ||
      state.phase === 'connected_wrong_chain'
    ) {
      return state;
    }
    return withCapabilities({
      ...state,
      phase: isCanonicalPositiveDecimal(state.exactInput)
        ? 'asset_ready'
        : 'connected_supported',
      assetId: event.assetId,
      ...emptyArtifacts
    });
  }

  if (event.type === 'amount_changed') {
    if (state.address === null || state.chainId !== supportedEconomicChainId) {
      return state;
    }
    return withCapabilities({
      ...state,
      phase:
        state.assetId !== null && isCanonicalPositiveDecimal(event.exactInput)
          ? 'asset_ready'
          : 'connected_supported',
      exactInput: event.exactInput,
      ...emptyArtifacts
    });
  }

  if (event.type === 'eligibility_requested') {
    return state.phase === 'asset_ready'
      ? withCapabilities({ ...state, phase: 'eligibility_pending' })
      : state;
  }
  if (event.type === 'eligibility_resolved') {
    return state.assetId !== null &&
      isCanonicalPositiveDecimal(state.exactInput)
      ? withCapabilities({
          ...state,
          phase: 'eligible',
          eligibility: event.eligibility
        })
      : state;
  }
  if (event.type === 'quotes_requested') {
    return state.phase === 'eligible'
      ? withCapabilities({ ...state, phase: 'quotes_pending', quotes: [] })
      : state;
  }
  if (event.type === 'quote_parameters_changed') {
    return state.eligibility !== null
      ? withCapabilities({
          ...state,
          phase: 'eligible',
          quotes: [],
          selectedVenueId: null,
          preflight: null,
          plan: null,
          gas: null,
          transactionHash: null
        })
      : state;
  }
  if (event.type === 'quotes_resolved') {
    if (state.phase !== 'quotes_pending') return state;
    const venueIds = new Set(event.quotes.map((quote) => quote.venueId));
    const comparable =
      event.quotes.length === 1 &&
      venueIds.size === 1 &&
      event.quotes.every((quote) => quote.status === 'available');
    return withCapabilities({
      ...state,
      phase: comparable ? 'quotes_ready' : 'quotes_unavailable',
      quotes: Object.freeze([...event.quotes]),
      selectedVenueId: null
    });
  }
  if (event.type === 'venue_selected') {
    if (
      state.phase !== 'quotes_ready' ||
      !state.quotes.some(
        (quote) =>
          quote.status === 'available' && quote.venueId === event.venueId
      )
    ) {
      return state;
    }
    return withCapabilities({
      ...state,
      phase: 'venue_selected',
      selectedVenueId: event.venueId
    });
  }
  if (event.type === 'preflight_resolved') {
    return state.phase === 'venue_selected'
      ? withCapabilities({
          ...state,
          phase: 'preflight_ready',
          preflight: event.preflight
        })
      : state;
  }
  if (event.type === 'plan_prepared') {
    return state.phase === 'preflight_ready'
      ? withCapabilities({
          ...state,
          phase: 'plan_prepared',
          plan: event.plan
        })
      : state;
  }
  if (event.type === 'gas_resolved') {
    return state.phase === 'plan_prepared'
      ? withCapabilities({ ...state, phase: 'review', gas: event.gas })
      : state;
  }
  if (event.type === 'review_confirmed') {
    return state.phase === 'review'
      ? withCapabilities({ ...state, phase: 'ready_to_send' })
      : state;
  }
  if (event.type === 'wallet_prompted') {
    return state.phase === 'ready_to_send'
      ? withCapabilities({ ...state, phase: 'wallet_prompted' })
      : state;
  }
  if (event.type === 'wallet_rejected') {
    return state.phase === 'wallet_prompted'
      ? withCapabilities({ ...state, phase: 'wallet_rejected' })
      : state;
  }
  if (event.type === 'submission_unknown') {
    return state.phase === 'wallet_prompted'
      ? withCapabilities({ ...state, phase: 'submission_unknown' })
      : state;
  }
  if (event.type === 'transaction_submitted') {
    return state.phase === 'wallet_prompted'
      ? withCapabilities({
          ...state,
          phase: 'submitted',
          transactionHash: event.transactionHash
        })
      : state;
  }
  if (event.type === 'receipt_resolved') {
    return state.transactionHash !== null
      ? withCapabilities({ ...state, phase: event.status })
      : state;
  }
  if (event.type === 'next_step_ready') {
    return state.phase === 'final' && state.plan !== null
      ? withCapabilities({
          ...state,
          phase: 'plan_prepared',
          gas: null,
          transactionHash: null
        })
      : state;
  }
  return state;
}
