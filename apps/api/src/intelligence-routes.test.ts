import { afterEach, describe, expect, it, vi } from 'vitest';
import { intelligenceResponseSchema } from '@project-dino/contracts/intelligence';
import { buildApp } from './app.js';
import type { IntelligencePort } from './intelligence-routes.js';

const apps: ReturnType<typeof buildApp>[] = [];
const assetId = `0x${'1'.repeat(64)}`;

const asset = {
  assetId,
  contractAddress: `0x${'2'.repeat(40)}` as const,
  name: 'Apple • Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://cdn.robinhood.com/aapl.png',
  status: 'active' as const,
  tradingCapabilities: null
};

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

describe('DINO Intelligence route', () => {
  it('grounds an answer in the selected official token and cited sources', async () => {
    const analyze = vi.fn<IntelligencePort['analyze']>(() =>
      Promise.resolve({
        answer:
          'Observed facts\nApple is the underlying issuer.\n\nRisks and unknowns\nToken liquidity can differ from AAPL.',
        citations: [
          {
            title: 'Apple investor relations',
            url: 'https://investor.apple.com/'
          }
        ]
      })
    );
    const app = buildApp({
      clock: () => new Date('2026-07-27T12:00:00.000Z'),
      robinhoodStockTokens: { list: () => Promise.resolve([asset]) },
      intelligence: { analyze }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/intelligence/analyze',
      payload: {
        assetId,
        messages: [{ role: 'user', content: 'What are the main risks?' }]
      }
    });

    expect(response.statusCode).toBe(200);
    const body = intelligenceResponseSchema.parse(response.json());
    expect(body.answer).toContain('Token liquidity');
    expect(body.citations).toEqual([
      {
        title: 'Apple investor relations',
        url: 'https://investor.apple.com/'
      }
    ]);
    expect(body.asset).toMatchObject({
      assetId,
      chainId: 4663,
      symbol: 'AAPL',
      source: 'robinhood_official_feed'
    });
    expect(body.disclaimer).toBe(
      'Research support only. Not financial advice.'
    );
    expect(analyze).toHaveBeenCalledOnce();
    expect(analyze.mock.calls[0]?.[0]).toMatchObject({
      asset: { assetId, symbol: 'AAPL' },
      locale: 'en',
      messages: [{ role: 'user', content: 'What are the main risks?' }]
    });
  });

  it('passes the requested Chinese locale to the research provider', async () => {
    const analyze = vi.fn<IntelligencePort['analyze']>(() =>
      Promise.resolve({
        answer: '已观察到的事实\n该代币与标的股票并不相同。',
        citations: []
      })
    );
    const app = buildApp({
      clock: () => new Date('2026-07-27T12:00:00.000Z'),
      robinhoodStockTokens: { list: () => Promise.resolve([asset]) },
      intelligence: { analyze }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/intelligence/analyze',
      payload: {
        assetId,
        locale: 'zh-CN',
        messages: [{ role: 'user', content: '主要风险有哪些？' }]
      }
    });

    expect(response.statusCode).toBe(200);
    const body = intelligenceResponseSchema.parse(response.json());
    expect(analyze).toHaveBeenCalledWith(
      expect.objectContaining({ locale: 'zh-CN' })
    );
    expect(body.citations[0]?.title).toBe('Robinhood 官方股票代币数据源');
    expect(body.disclaimer).toBe('仅供研究参考，不构成投资建议。');
  });

  it('fails closed without configuration or official asset evidence', async () => {
    const missingIntelligence = buildApp({
      robinhoodStockTokens: { list: () => Promise.resolve([asset]) }
    });
    const missingAsset = buildApp({
      robinhoodStockTokens: { list: () => Promise.resolve([]) },
      intelligence: {
        analyze: () =>
          Promise.resolve({
            answer: 'No answer',
            citations: [{ title: 'Source', url: 'https://example.com/' }]
          })
      }
    });
    apps.push(missingIntelligence, missingAsset);

    const payload = {
      assetId,
      messages: [{ role: 'user', content: 'Analyze this token.' }]
    };
    const unavailable = await missingIntelligence.inject({
      method: 'POST',
      url: '/intelligence/analyze',
      payload
    });
    const unsupported = await missingAsset.inject({
      method: 'POST',
      url: '/intelligence/analyze',
      payload
    });

    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.json()).toEqual({
      error: 'intelligence_not_configured'
    });
    expect(unsupported.statusCode).toBe(404);
    expect(unsupported.json()).toEqual({ error: 'asset_not_found' });
  });

  it('rejects invalid conversations without invoking the model', async () => {
    const analyze = vi.fn();
    const app = buildApp({
      robinhoodStockTokens: { list: () => Promise.resolve([asset]) },
      intelligence: { analyze }
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/intelligence/analyze',
      payload: {
        assetId,
        messages: [{ role: 'assistant', content: 'Tell me what to buy.' }]
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(analyze).not.toHaveBeenCalled();
  });
});
