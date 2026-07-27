import { describe, expect, it, vi } from 'vitest';
import {
  ROBINHOOD_STOCK_TOKEN_ASSETS_URL,
  RobinhoodStockTokenSource,
  parseRobinhoodStockTokenAssets
} from './robinhood-stock-token-source.js';

const asset = {
  id: `0x${'1'.repeat(64)}`,
  tokenSymbol: 'AAPL',
  tokenName: 'Apple • Robinhood Token',
  deployments: [
    {
      contractAddress: '0x1Cdad396DB64BDa184d5182A97Dd9B3C62100b7D',
      chainId: 4663
    }
  ],
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: '',
  logoUrl:
    'https://cdn.robinhood.com/ncw_assets/logos/0x1cdad396db64bda184d5182a97dd9b3c62100b7d.png',
  tradingCapabilities: {
    market: {
      whole: 'TRADING_STATUS_TRADABLE',
      fractional: 'TRADING_STATUS_TRADABLE'
    },
    extended: {
      whole: 'TRADING_STATUS_TRADABLE',
      fractional: 'TRADING_STATUS_TRADABLE'
    },
    overnight: {
      whole: 'TRADING_STATUS_TRADABLE',
      fractional: 'TRADING_STATUS_TRADABLE'
    }
  },
  status: 'ASSET_STATUS_ACTIVE'
} as const;

function response(
  body: unknown,
  overrides: Partial<{
    ok: boolean;
    status: number;
    url: string;
    contentType: string | null;
  }> = {}
) {
  const values = {
    ok: true,
    status: 200,
    url: ROBINHOOD_STOCK_TOKEN_ASSETS_URL,
    contentType: 'application/json',
    ...overrides
  };
  return {
    ok: values.ok,
    status: values.status,
    url: values.url,
    headers: {
      get(name: string) {
        return name.toLowerCase() === 'content-type'
          ? values.contentType
          : null;
      }
    },
    json: () => Promise.resolve(body)
  };
}

describe('Robinhood official Stock Token source', () => {
  it('parses active mainnet deployments into a deterministic bounded list', () => {
    const parsed = parseRobinhoodStockTokenAssets({
      assets: [
        {
          ...asset,
          deployments: [
            { contractAddress: `0x${'2'.repeat(40)}`, chainId: 46630 },
            asset.deployments[0]
          ]
        }
      ]
    });

    expect(parsed).toEqual([
      {
        assetId: asset.id,
        contractAddress: asset.deployments[0].contractAddress,
        name: asset.tokenName,
        symbol: asset.tokenSymbol,
        currentMultiplier: asset.currentMultiplier,
        pendingMultiplier: null,
        logoUrl: asset.logoUrl,
        status: 'active',
        tradingCapabilities: {
          market: { whole: 'tradable', fractional: 'tradable' },
          extended: { whole: 'tradable', fractional: 'tradable' },
          overnight: { whole: 'tradable', fractional: 'tradable' }
        }
      }
    ]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed[0])).toBe(true);
  });

  it('preserves inactive assets without presenting them as active', () => {
    const parsed = parseRobinhoodStockTokenAssets({
      assets: [{ ...asset, status: 'ASSET_STATUS_INACTIVE' }]
    });

    expect(parsed[0]?.status).toBe('inactive');
  });

  it.each([
    ['unknown fields', { assets: [{ ...asset, unexpected: true }] }],
    ['duplicate asset ids', { assets: [asset, asset] }],
    [
      'duplicate mainnet contracts',
      {
        assets: [
          asset,
          {
            ...asset,
            id: `0x${'2'.repeat(64)}`,
            tokenSymbol: 'MSFT'
          }
        ]
      }
    ],
    [
      'malformed multipliers',
      { assets: [{ ...asset, currentMultiplier: '1.0' }] }
    ],
    [
      'zero current multiplier',
      { assets: [{ ...asset, currentMultiplier: '0.000000000000000000' }] }
    ],
    [
      'zero pending multiplier',
      { assets: [{ ...asset, pendingMultiplier: '0.000000000000000000' }] }
    ],
    ['missing mainnet deployment', { assets: [{ ...asset, deployments: [] }] }]
  ])('rejects %s', (_description, input) => {
    expect(() => parseRobinhoodStockTokenAssets(input)).toThrow();
  });

  it('fetches only the exact official HTTPS endpoint without credentials', async () => {
    const transport = vi.fn(() =>
      Promise.resolve(response({ assets: [asset] }))
    );
    const source = new RobinhoodStockTokenSource({ transport });

    await expect(source.list()).resolves.toHaveLength(1);
    expect(transport).toHaveBeenCalledOnce();
    expect(transport).toHaveBeenCalledWith(
      ROBINHOOD_STOCK_TOKEN_ASSETS_URL,
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        headers: { accept: 'application/json' }
      })
    );
  });

  it.each([
    [
      'redirected origin',
      response({ assets: [asset] }, { url: 'https://example.com/assets' })
    ],
    [
      'non-JSON response',
      response({ assets: [asset] }, { contentType: 'text/html' })
    ],
    ['HTTP failure', response({}, { ok: false, status: 503 })]
  ])('fails closed for a %s', async (_description, result) => {
    const source = new RobinhoodStockTokenSource({
      transport: () => Promise.resolve(result)
    });

    await expect(source.list()).rejects.toThrow();
  });
});
