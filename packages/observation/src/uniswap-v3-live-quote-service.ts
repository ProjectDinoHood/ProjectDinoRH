import {
  trackBRouterPolicySchema,
  unsignedDecimalStringSchema,
  type TrackBQuotePort,
  type TrackBQuoteRequest,
  type TrackBRouterPolicy
} from '@project-dino/contracts';
import { collectTrackBVenueQuoteComparison } from './venue-quote-adapters.js';
import type { TrackBVenueQuoteAdapterPort } from './venue-quote-adapters.js';

export interface TrackBReferenceBlockPort {
  read(): Promise<Readonly<{ blockNumber: string }>>;
}

export function createUniswapV3LiveQuoteRegistryService(
  input: Readonly<{
    markets: readonly Readonly<{
      policy: TrackBRouterPolicy;
      adapter: TrackBVenueQuoteAdapterPort;
    }>[];
    referenceBlocks: TrackBReferenceBlockPort;
    clock?: () => Date;
  }>
): TrackBQuotePort {
  if (input.markets.length === 0) {
    throw new Error('Uniswap live quote registry is empty.');
  }
  const services = new Map<string, TrackBQuotePort>();
  for (const market of input.markets) {
    const policy = trackBRouterPolicySchema.parse(
      structuredClone(market.policy)
    );
    const assetId = policy.assetId.toLowerCase();
    if (services.has(assetId)) {
      throw new Error(
        'Uniswap live quote registry contains a duplicate asset.'
      );
    }
    services.set(
      assetId,
      createUniswapV3LiveQuoteService({
        policy,
        adapter: market.adapter,
        referenceBlocks: input.referenceBlocks,
        ...(input.clock === undefined ? {} : { clock: input.clock })
      })
    );
  }
  return Object.freeze({
    quote(request: TrackBQuoteRequest) {
      const service = services.get(request.assetId.toLowerCase());
      if (service === undefined) {
        return Promise.reject(
          new Error('The requested Uniswap market is not approved.')
        );
      }
      return service.quote(request);
    }
  });
}

export function createUniswapV3LiveQuoteService(
  input: Readonly<{
    policy: TrackBRouterPolicy;
    adapter: TrackBVenueQuoteAdapterPort;
    referenceBlocks: TrackBReferenceBlockPort;
    clock?: () => Date;
  }>
): TrackBQuotePort {
  const policy = trackBRouterPolicySchema.parse(structuredClone(input.policy));
  const venue = policy.approvedVenues[0];
  if (
    venue.venueId !== 'venue:uniswap:v3' ||
    venue.adapterId !== 'adapter:uniswap:v3:direct' ||
    input.adapter?.venueId !== venue.venueId ||
    input.adapter?.adapterId !== venue.adapterId ||
    typeof input.adapter.quote !== 'function' ||
    typeof input.referenceBlocks?.read !== 'function'
  ) {
    throw new Error('Uniswap live quote service binding is invalid.');
  }
  const clock = input.clock ?? (() => new Date());
  return Object.freeze({
    async quote(request: TrackBQuoteRequest) {
      const now = clock();
      if (
        !(now instanceof Date) ||
        Reflect.getPrototypeOf(now) !== Date.prototype ||
        !Number.isFinite(now.getTime())
      ) {
        throw new Error('Uniswap live quote clock is invalid.');
      }
      const rawReference = await input.referenceBlocks.read();
      const referenceBlock = unsignedDecimalStringSchema.parse(
        structuredClone(rawReference).blockNumber
      );
      if (referenceBlock === '0') {
        throw new Error('Uniswap live quote reference block is invalid.');
      }
      const observedAt = now.toISOString();
      const expiresAt = new Date(
        now.getTime() + policy.quoteTtlSeconds * 1000
      ).toISOString();
      return collectTrackBVenueQuoteComparison(
        {
          environment: 'mainnet',
          policy,
          request,
          comparisonReferenceBlock: referenceBlock,
          comparisonObservedAt: observedAt,
          comparisonExpiresAt: expiresAt,
          schemaVersion: '1.0.0'
        },
        [input.adapter],
        now
      );
    }
  });
}
