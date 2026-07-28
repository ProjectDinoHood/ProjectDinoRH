import {
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_STOCK_TOKEN_SOURCE_URL,
  robinhoodStockTokenSchema
} from '@project-dino/contracts/robinhood-stock-tokens';
import {
  intelligenceRequestSchema,
  intelligenceResponseSchema,
  type IntelligenceCitation,
  type IntelligenceMessage,
  type IntelligenceAsset
} from '@project-dino/contracts/intelligence';
import type { FastifyInstance } from 'fastify';
import type { RateLimitPort } from './api-security.js';
import type { RobinhoodStockTokenCatalogPort } from './robinhood-stock-token-routes.js';

export interface IntelligencePort {
  analyze(input: {
    asset: IntelligenceAsset;
    locale: 'en' | 'zh-CN';
    messages: readonly IntelligenceMessage[];
  }): Promise<{
    answer: string;
    citations: readonly IntelligenceCitation[];
  }>;
}

export function registerIntelligenceRoutes(
  app: FastifyInstance,
  options: Readonly<{
    clock: () => Date;
    intelligence?: IntelligencePort;
    limiter: RateLimitPort;
    stockTokens?: RobinhoodStockTokenCatalogPort;
  }>
): void {
  app.post('/intelligence/analyze', async (request, reply) => {
    const parsed = intelligenceRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    if (!options.intelligence) {
      return reply.code(503).send({ error: 'intelligence_not_configured' });
    }
    if (!options.stockTokens) {
      return reply.code(503).send({ error: 'robinhood_feed_unavailable' });
    }

    const attempt = await options.limiter.attempt(
      'dino_intelligence',
      request.ip
    );
    if (!attempt.allowed) {
      reply.header('retry-after', String(attempt.retryAfterSeconds));
      return reply.code(429).send({ error: 'rate_limited' });
    }

    try {
      const rawAsset = (await options.stockTokens.list()).find(
        (candidate) => candidate.assetId === parsed.data.assetId
      );
      if (!rawAsset) {
        return reply.code(404).send({ error: 'asset_not_found' });
      }
      const now = options.clock().toISOString();
      const officialAsset = robinhoodStockTokenSchema.parse({
        ...rawAsset,
        chainId: ROBINHOOD_CHAIN_ID,
        source: 'robinhood_official_feed'
      });
      const asset: IntelligenceAsset = {
        assetId: officialAsset.assetId,
        chainId: officialAsset.chainId,
        contractAddress: officialAsset.contractAddress,
        name: officialAsset.name,
        symbol: officialAsset.symbol,
        status: officialAsset.status,
        source: officialAsset.source,
        asOf: now
      };
      const result = await options.intelligence.analyze({
        asset,
        locale: parsed.data.locale,
        messages: parsed.data.messages
      });
      const citations =
        result.citations.length > 0
          ? result.citations
          : [
              {
                title:
                  parsed.data.locale === 'zh-CN'
                    ? 'Robinhood 官方股票代币数据源'
                    : 'Robinhood official Stock Token feed',
                url: ROBINHOOD_STOCK_TOKEN_SOURCE_URL
              }
            ];

      return intelligenceResponseSchema.parse({
        answer: result.answer,
        citations,
        asset,
        generatedAt: now,
        disclaimer:
          parsed.data.locale === 'zh-CN'
            ? '仅供研究参考，不构成投资建议。'
            : 'Research support only. Not financial advice.'
      });
    } catch {
      return reply.code(503).send({ error: 'intelligence_unavailable' });
    }
  });
}
