import { describe, expect, it } from 'vitest';
import {
  approvedStockTokenUniswapMarkets,
  approvedStockTokenUniswapMarketForAsset
} from './approved-stock-token-uniswap-registry.js';

describe('approved Stock Token/USDG Uniswap registry', () => {
  it('pins the 63 live-quoteable markets from the owner-approved pool audit', () => {
    expect(approvedStockTokenUniswapMarkets).toHaveLength(63);
    expect(
      new Set(approvedStockTokenUniswapMarkets.map(({ assetId }) => assetId))
        .size
    ).toBe(approvedStockTokenUniswapMarkets.length);
    expect(
      new Set(
        approvedStockTokenUniswapMarkets.map(({ config }) =>
          config.pool.toLowerCase()
        )
      ).size
    ).toBe(approvedStockTokenUniswapMarkets.length);

    for (const market of approvedStockTokenUniswapMarkets) {
      expect(market.policy.assetId).toBe(market.assetId);
      expect(market.policy.assetContract.toLowerCase()).toBe(
        market.config.stockToken.toLowerCase()
      );
      expect(market.policy.tokenOut.toLowerCase()).toBe(
        market.config.stockToken.toLowerCase()
      );
      expect(market.policy.tokenIn.toLowerCase()).toBe(
        market.config.usdG.toLowerCase()
      );
      expect(BigInt(market.config.minimumLiquidity)).toBeGreaterThan(0n);
      expect(market.config.maximumPriceImpactBps).toBe(100);
      expect(approvedStockTokenUniswapMarketForAsset(market.assetId)).toBe(
        market
      );
    }
  });

  it('includes AAPL and excludes pools that failed the live safety audit', () => {
    expect(
      approvedStockTokenUniswapMarkets.some(({ symbol }) => symbol === 'AAPL')
    ).toBe(true);
    for (const symbol of ['SATS', 'MSFT', 'UPS', 'GOOGL', 'RIVN']) {
      expect(
        approvedStockTokenUniswapMarkets.some(
          (market) => market.symbol === symbol
        )
      ).toBe(false);
    }
  });
});
