import { describe, expect, it } from 'vitest';
import {
  robinhoodStockTokenPageSchema,
  robinhoodStockTokenQuerySchema
} from './robinhood-stock-tokens.js';

const asset = {
  assetId: `0x${'1'.repeat(64)}`,
  chainId: 4663,
  contractAddress: `0x${'2'.repeat(40)}`,
  name: 'Apple • Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/aapl.png',
  status: 'active',
  tradingCapabilities: {
    market: { whole: 'tradable', fractional: 'tradable' },
    extended: { whole: 'tradable', fractional: 'tradable' },
    overnight: { whole: 'tradable', fractional: 'tradable' }
  },
  source: 'robinhood_official_feed'
} as const;

describe('Robinhood Stock Token public contracts', () => {
  it('parses a bounded official-feed page', () => {
    expect(
      robinhoodStockTokenPageSchema.parse({
        items: [asset],
        total: 96,
        nextAfterAssetId: null,
        asOf: '2026-07-22T12:00:00.000Z',
        sourceUrl: 'https://api.robinhood.com/rhj/assets',
        schemaVersion: '1.0.0'
      })
    ).toEqual(expect.objectContaining({ items: [asset], total: 96 }));
  });

  it('normalizes defaults and rejects unbounded searches', () => {
    expect(robinhoodStockTokenQuerySchema.parse({})).toEqual({
      limit: 24,
      status: 'all'
    });
    expect(() =>
      robinhoodStockTokenQuerySchema.parse({ query: 'x'.repeat(81) })
    ).toThrow();
  });
});
