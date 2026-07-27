import type { RobinhoodStockTokenSourceAsset } from './robinhood-stock-token-source.js';
import {
  deriveTrackBMarketEligibilityCandidates,
  type TrackBMarketEligibilityCandidate,
  type TrackBUniswapV3PoolBinding
} from './track-b-market-eligibility.js';

export interface RobinhoodStockTokenListPort {
  list(): Promise<readonly Readonly<RobinhoodStockTokenSourceAsset>[]>;
}

export class UniswapV3EligibleAssetSource {
  readonly #robinhood: RobinhoodStockTokenListPort;
  readonly #poolBindings: readonly Readonly<TrackBUniswapV3PoolBinding>[];

  constructor(
    robinhood: RobinhoodStockTokenListPort,
    poolBindings: readonly Readonly<TrackBUniswapV3PoolBinding>[]
  ) {
    const bindings = poolBindings;
    if (typeof robinhood?.list !== 'function' || !Array.isArray(poolBindings)) {
      throw new Error('Uniswap eligible asset source is invalid.');
    }
    this.#robinhood = robinhood;
    this.#poolBindings = Object.freeze(
      bindings.map((binding) => Object.freeze({ ...binding }))
    );
  }

  async list(): Promise<readonly TrackBMarketEligibilityCandidate[]> {
    const assets = await this.#robinhood.list();
    return deriveTrackBMarketEligibilityCandidates(assets, this.#poolBindings);
  }
}
