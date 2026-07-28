import { describe, expect, it } from 'vitest';
import {
  intelligenceRequestSchema,
  intelligenceResponseSchema
} from './intelligence.js';

const assetId = `0x${'1'.repeat(64)}`;

describe('DINO Intelligence contracts', () => {
  it('accepts a bounded research conversation with a user question last', () => {
    expect(
      intelligenceRequestSchema.parse({
        assetId,
        messages: [{ role: 'user', content: 'What are the main risks?' }]
      })
    ).toEqual({
      assetId,
      locale: 'en',
      messages: [{ role: 'user', content: 'What are the main risks?' }]
    });
    expect(() =>
      intelligenceRequestSchema.parse({
        assetId,
        messages: [{ role: 'assistant', content: 'Unprompted answer' }]
      })
    ).toThrow();
  });

  it('accepts an explicit Simplified Chinese response locale', () => {
    expect(
      intelligenceRequestSchema.parse({
        assetId,
        locale: 'zh-CN',
        messages: [{ role: 'user', content: '主要风险有哪些？' }]
      }).locale
    ).toBe('zh-CN');
  });

  it('requires evidence and the fixed research disclaimer', () => {
    expect(() =>
      intelligenceResponseSchema.parse({
        answer: 'Observed facts',
        citations: [],
        asset: {
          assetId,
          chainId: 4663,
          contractAddress: `0x${'2'.repeat(40)}`,
          name: 'Apple Robinhood Token',
          symbol: 'AAPL',
          status: 'active',
          source: 'robinhood_official_feed',
          asOf: '2026-07-27T12:00:00.000Z'
        },
        generatedAt: '2026-07-27T12:00:01.000Z',
        disclaimer: 'Research support only. Not financial advice.'
      })
    ).toThrow();
  });
});
