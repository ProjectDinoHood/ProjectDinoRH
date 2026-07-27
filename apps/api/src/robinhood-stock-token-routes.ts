import {
  ROBINHOOD_CHAIN_ID,
  ROBINHOOD_STOCK_TOKEN_SOURCE_URL,
  robinhoodStockTokenPageSchema,
  robinhoodStockTokenQuerySchema,
  robinhoodStockTokenSchema,
  type RobinhoodStockToken
} from '@project-dino/contracts/robinhood-stock-tokens';
import type { FastifyInstance } from 'fastify';

export type RobinhoodStockTokenSourceItem = Omit<
  RobinhoodStockToken,
  'chainId' | 'source'
>;

export interface RobinhoodStockTokenCatalogPort {
  list(): Promise<readonly Readonly<RobinhoodStockTokenSourceItem>[]>;
}

function matchesQuery(asset: RobinhoodStockToken, query: string): boolean {
  const normalized = query.toLocaleLowerCase('en-US');
  return [asset.name, asset.symbol, asset.contractAddress, asset.assetId].some(
    (value) => value.toLocaleLowerCase('en-US').includes(normalized)
  );
}

export function registerRobinhoodStockTokenRoutes(
  app: FastifyInstance,
  options: Readonly<{
    clock: () => Date;
    source?: RobinhoodStockTokenCatalogPort;
  }>
): void {
  app.get('/robinhood/stock-tokens', async (request, reply) => {
    const query = robinhoodStockTokenQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: 'invalid_request' });
    }
    if (!options.source) {
      return reply.code(503).send({ error: 'robinhood_feed_unavailable' });
    }

    try {
      const assets = (await options.source.list()).map((asset) =>
        robinhoodStockTokenSchema.parse({
          ...asset,
          chainId: ROBINHOOD_CHAIN_ID,
          source: 'robinhood_official_feed'
        })
      );
      const filtered = assets.filter(
        (asset) =>
          (query.data.status === 'all' || asset.status === query.data.status) &&
          (!query.data.query || matchesQuery(asset, query.data.query))
      );
      const afterIndex = query.data.afterAssetId
        ? filtered.findIndex(
            (asset) => asset.assetId === query.data.afterAssetId
          )
        : -1;
      if (query.data.afterAssetId && afterIndex < 0) {
        return reply.code(400).send({ error: 'invalid_request' });
      }
      const start = afterIndex + 1;
      const items = filtered.slice(start, start + query.data.limit);
      const hasNext = start + items.length < filtered.length;
      const asOf = options.clock().toISOString();

      return robinhoodStockTokenPageSchema.parse({
        items,
        total: filtered.length,
        nextAfterAssetId: hasNext ? items.at(-1)?.assetId : null,
        asOf,
        sourceUrl: ROBINHOOD_STOCK_TOKEN_SOURCE_URL,
        schemaVersion: '1.0.0'
      });
    } catch {
      return reply.code(503).send({ error: 'robinhood_feed_unavailable' });
    }
  });
}
