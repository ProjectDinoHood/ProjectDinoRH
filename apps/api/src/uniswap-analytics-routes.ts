import {
  uniswapAnalyticsQuerySchema,
  uniswapAnalyticsResponseSchema
} from '@project-dino/contracts/uniswap-analytics';
import { approvedStockTokenUniswapMarketForAsset } from '@project-dino/observation';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { UniswapAnalyticsPort } from './uniswap-analytics.js';

const paramsSchema = z
  .object({
    assetId: z.string().regex(/^0x[a-fA-F0-9]{64}$/)
  })
  .strict();

export function registerUniswapAnalyticsRoutes(
  app: FastifyInstance,
  options: Readonly<{
    analytics?: UniswapAnalyticsPort;
    clock: () => Date;
  }>
): void {
  app.get<{ Params: { assetId: string } }>(
    '/robinhood/stock-tokens/:assetId/analytics',
    async (request, reply) => {
      const params = paramsSchema.safeParse(request.params);
      const query = uniswapAnalyticsQuerySchema.safeParse(request.query);
      if (!params.success || !query.success) {
        return reply.code(400).send({ error: 'invalid_request' });
      }
      const market = approvedStockTokenUniswapMarketForAsset(
        params.data.assetId
      );
      if (!market) {
        return reply.code(404).send({ error: 'analytics_market_not_found' });
      }
      if (!options.analytics) {
        return reply.code(503).send({ error: 'analytics_not_configured' });
      }

      try {
        return uniswapAnalyticsResponseSchema.parse(
          await options.analytics.read({
            market,
            days: query.data.days,
            observedAt: options.clock()
          })
        );
      } catch {
        return reply.code(503).send({ error: 'analytics_unavailable' });
      }
    }
  );
}
