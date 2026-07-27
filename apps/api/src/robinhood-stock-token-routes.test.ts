import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

const asset = (overrides: Record<string, unknown> = {}) => ({
  assetId: `0x${'1'.repeat(64)}`,
  contractAddress: `0x${'2'.repeat(40)}` as const,
  name: 'Apple • Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/aapl.png',
  status: 'active' as const,
  tradingCapabilities: {
    market: { whole: 'tradable' as const, fractional: 'tradable' as const },
    extended: { whole: 'tradable' as const, fractional: 'tradable' as const },
    overnight: { whole: 'tradable' as const, fractional: 'tradable' as const }
  },
  ...overrides
});

describe('Robinhood Stock Token public route', () => {
  it('searches the complete official list and never grants DEX eligibility', async () => {
    const list = vi.fn(() =>
      Promise.resolve([
        asset(),
        asset({
          assetId: `0x${'3'.repeat(64)}`,
          contractAddress: `0x${'4'.repeat(40)}`,
          name: 'Microsoft • Robinhood Token',
          symbol: 'MSFT'
        })
      ])
    );
    const app = buildApp({
      clock: () => new Date('2026-07-22T12:00:00.000Z'),
      robinhoodStockTokens: { list }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/robinhood/stock-tokens?query=AAPL&limit=24&status=all'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(
      expect.objectContaining({
        total: 1,
        nextAfterAssetId: null,
        items: [
          expect.objectContaining({
            symbol: 'AAPL',
            chainId: 4663,
            source: 'robinhood_official_feed'
          })
        ]
      })
    );
    expect(response.body).not.toContain('eligible');
    expect(list).toHaveBeenCalledOnce();
  });

  it('fails closed when the official feed is missing or unavailable', async () => {
    const missing = buildApp();
    const failing = buildApp({
      robinhoodStockTokens: {
        list: () => Promise.reject(new Error('private upstream detail'))
      }
    });
    apps.push(missing, failing);

    for (const app of [missing, failing]) {
      const response = await app.inject({
        method: 'GET',
        url: '/robinhood/stock-tokens'
      });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'robinhood_feed_unavailable' });
      expect(response.body).not.toContain('private upstream detail');
    }
  });
});
