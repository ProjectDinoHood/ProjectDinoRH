import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import {
  assetHistoryResponseSchema,
  assetSummarySchema,
  assetsResponseSchema,
  documentsResponseSchema,
  networkStatusSchema,
  openAlertsResponseSchema,
  operationsSecurityPolicySchema,
  receiptResponseSchema,
  transactionHashSchema,
  walletAddressSchema,
  walletHoldingsResponseSchema,
  type OperationsSecurityPolicy
} from '@project-dino/contracts';
import type { AssetSummary } from '@project-dino/contracts';
import Fastify, { LogController } from 'fastify';
import type { FastifyServerOptions } from 'fastify';
import type {
  PublicAlertPort,
  PublicDocumentPort,
  PublicHistoryPort,
  NetworkStatusPort,
  PublicStatePort,
  ReceiptObservationPort,
  WalletObservationPort
} from './ports.js';
import { registerApiSecurityBoundary } from './api-security.js';
import {
  registerEconomicRoutes,
  type EconomicRouteOptions
} from './economic-routes.js';
import { createPassportEvidenceExport } from './passport-evidence-export.js';
import { registerOperationsSecurityRoutes } from './operations-security.js';
import {
  registerRobinhoodStockTokenRoutes,
  type RobinhoodStockTokenCatalogPort
} from './robinhood-stock-token-routes.js';
import {
  registerIntelligenceRoutes,
  type IntelligencePort
} from './intelligence-routes.js';
import { registerUniswapAnalyticsRoutes } from './uniswap-analytics-routes.js';
import type { UniswapAnalyticsPort } from './uniswap-analytics.js';
import {
  registerUniswapPermissionRoutes,
  type UniswapPermissionPort
} from './uniswap-permission-routes.js';

type OperationsSecurityRouteOptions = Parameters<
  typeof registerOperationsSecurityRoutes
>[1];

export interface AppOptions {
  clock?: () => Date;
  economic?: EconomicRouteOptions;
  intelligence?: IntelligencePort;
  uniswapPermissions?: UniswapPermissionPort;
  logger?: FastifyServerOptions['logger'];
  operationsSecurity?: Omit<
    OperationsSecurityRouteOptions,
    'clock' | 'limiter'
  >;
  operationsSecurityPolicy?: OperationsSecurityPolicy;
  networkStatus?: NetworkStatusPort;
  publicAlerts?: PublicAlertPort;
  publicDocuments?: PublicDocumentPort;
  publicHistory?: PublicHistoryPort;
  publicState?: PublicStatePort;
  receiptObservation?: ReceiptObservationPort;
  robinhoodStockTokens?: RobinhoodStockTokenCatalogPort;
  uniswapAnalytics?: UniswapAnalyticsPort;
  walletObservation?: WalletObservationPort;
}

async function findRequestedAsset(
  publicState: PublicStatePort | undefined,
  rawAssetId: string
): Promise<AssetSummary | null> {
  const requestedAssetId = assetSummarySchema.shape.id.safeParse(rawAssetId);
  if (!requestedAssetId.success || !publicState) {
    return null;
  }

  const asset = await publicState.findAsset(requestedAssetId.data);
  if (asset && asset.id !== requestedAssetId.data) {
    throw new Error('Asset lookup did not match the request.');
  }
  return asset;
}

function requireAssetEvidence<T extends { assetId: string | null }>(
  records: T[],
  assetId: string
): T[] {
  if (records.some((record) => record.assetId !== assetId)) {
    throw new Error('Evidence does not match the requested asset.');
  }
  return records;
}

export function buildApp(options: AppOptions = {}) {
  const clock = options.clock ?? (() => new Date());
  const app = Fastify({
    logger: options.logger ?? false,
    logController: new LogController({ disableRequestLogging: true })
  });
  const operationsSecurityPolicy = operationsSecurityPolicySchema.parse(
    options.operationsSecurityPolicy ?? {}
  );
  const limiter = registerApiSecurityBoundary(app, {
    clock,
    policy: operationsSecurityPolicy
  });

  void app.register(cors, {
    origin: Array.from(
      new Set([
        'http://127.0.0.1:5173',
        'http://localhost:5173',
        ...(options.economic?.allowedOrigins ?? [])
      ])
    )
  });
  void app.register(swagger, {
    openapi: {
      info: { title: 'PROJECT DINO public API', version: '0.1.0' }
    }
  });

  registerOperationsSecurityRoutes(app, {
    clock,
    limiter,
    ...options.operationsSecurity
  });
  if (options.economic) registerEconomicRoutes(app, options.economic);
  registerRobinhoodStockTokenRoutes(app, {
    clock,
    ...(options.robinhoodStockTokens
      ? { source: options.robinhoodStockTokens }
      : {})
  });
  registerIntelligenceRoutes(app, {
    clock,
    limiter,
    ...(options.intelligence ? { intelligence: options.intelligence } : {}),
    ...(options.robinhoodStockTokens
      ? { stockTokens: options.robinhoodStockTokens }
      : {})
  });
  registerUniswapAnalyticsRoutes(app, {
    clock,
    ...(options.uniswapAnalytics ? { analytics: options.uniswapAnalytics } : {})
  });
  registerUniswapPermissionRoutes(app, {
    limiter,
    ...(options.uniswapPermissions
      ? { permissions: options.uniswapPermissions }
      : {})
  });

  app.get('/health', () => ({ status: 'ok' }));

  app.get('/assets', async (_request, reply) => {
    try {
      if (!options.publicState) {
        return assetsResponseSchema.parse({
          data: [],
          asOf: clock().toISOString(),
          qualified: false
        });
      }
      return assetsResponseSchema.parse(await options.publicState.listAssets());
    } catch {
      return reply.code(503).send({ error: 'catalog_unavailable' });
    }
  });

  app.get<{ Params: { id: string } }>('/assets/:id', async (request, reply) => {
    try {
      const asset = await findRequestedAsset(
        options.publicState,
        request.params.id
      );
      if (!asset) {
        return reply.code(404).send({ error: 'asset_not_found' });
      }
      return assetSummarySchema.parse(asset);
    } catch {
      return reply.code(503).send({ error: 'asset_unavailable' });
    }
  });

  app.get<{ Params: { id: string } }>(
    '/assets/:id/documents',
    async (request, reply) => {
      try {
        const asset = await findRequestedAsset(
          options.publicState,
          request.params.id
        );
        if (!asset) {
          return reply.code(404).send({ error: 'asset_not_found' });
        }
        if (!options.publicDocuments) {
          return reply
            .code(503)
            .send({ error: 'document_store_not_configured' });
        }
        return documentsResponseSchema.parse({
          data: requireAssetEvidence(
            await options.publicDocuments.listForAsset({
              assetId: asset.id,
              limit: 100
            }),
            asset.id
          ),
          asOf: clock().toISOString()
        });
      } catch {
        return reply.code(503).send({ error: 'documents_unavailable' });
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/assets/:id/history',
    async (request, reply) => {
      try {
        const asset = await findRequestedAsset(
          options.publicState,
          request.params.id
        );
        if (!asset) {
          return reply.code(404).send({ error: 'asset_not_found' });
        }
        if (!options.publicHistory) {
          return reply
            .code(503)
            .send({ error: 'history_store_not_configured' });
        }
        return assetHistoryResponseSchema.parse({
          data: requireAssetEvidence(
            await options.publicHistory.listForAsset({
              assetId: asset.id,
              limit: 100
            }),
            asset.id
          ),
          asOf: clock().toISOString()
        });
      } catch {
        return reply.code(503).send({ error: 'history_unavailable' });
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/assets/:id/evidence-export',
    async (request, reply) => {
      try {
        const asset = await findRequestedAsset(
          options.publicState,
          request.params.id
        );
        if (!asset) {
          return reply.code(404).send({ error: 'asset_not_found' });
        }
        if (
          !options.publicDocuments ||
          !options.publicAlerts ||
          !options.publicHistory
        ) {
          return reply.code(503).send({ error: 'evidence_export_unavailable' });
        }
        const [documents, alerts, history] = await Promise.all([
          options.publicDocuments.listForAsset({
            assetId: asset.id,
            limit: 100
          }),
          options.publicAlerts.listOpen({ assetId: asset.id, limit: 100 }),
          options.publicHistory.listForAsset({ assetId: asset.id, limit: 100 })
        ]);
        const evidence = createPassportEvidenceExport({
          asset,
          documents,
          alerts,
          history,
          generatedAt: clock()
        });
        return reply
          .header(
            'content-disposition',
            'attachment; filename="project-dino-passport-evidence.json"'
          )
          .send(evidence);
      } catch {
        return reply.code(503).send({ error: 'evidence_export_unavailable' });
      }
    }
  );

  app.get('/network/status', async (_request, reply) => {
    try {
      const source = options.publicState ?? options.networkStatus;
      if (!source) {
        return networkStatusSchema.parse({
          networkName: null,
          chainId: null,
          status: 'unavailable',
          latestObservedBlock: null,
          providerAgreement: 'unknown',
          accessEnabled: false,
          checkedAt: clock().toISOString()
        });
      }
      return networkStatusSchema.parse(await source.getNetworkStatus());
    } catch {
      return reply.code(503).send({ error: 'network_status_unavailable' });
    }
  });

  app.get('/alerts', async (_request, reply) => {
    if (!options.publicAlerts) {
      return reply.code(503).send({ error: 'alert_store_not_configured' });
    }
    try {
      return openAlertsResponseSchema.parse({
        data: await options.publicAlerts.listOpen({ limit: 100 }),
        asOf: clock().toISOString()
      });
    } catch {
      return reply.code(503).send({ error: 'alerts_unavailable' });
    }
  });

  app.get<{ Params: { id: string } }>(
    '/assets/:id/alerts',
    async (request, reply) => {
      try {
        const asset = await findRequestedAsset(
          options.publicState,
          request.params.id
        );
        if (!asset) {
          return reply.code(404).send({ error: 'asset_not_found' });
        }
        if (!options.publicAlerts) {
          return reply.code(503).send({ error: 'alert_store_not_configured' });
        }
        return openAlertsResponseSchema.parse({
          data: requireAssetEvidence(
            await options.publicAlerts.listOpen({
              assetId: asset.id,
              limit: 100
            }),
            asset.id
          ),
          asOf: clock().toISOString()
        });
      } catch {
        return reply.code(503).send({ error: 'alerts_unavailable' });
      }
    }
  );

  app.get<{ Params: { address: string } }>(
    '/wallets/:address/holdings',
    async (request, reply) => {
      const address = walletAddressSchema.safeParse(request.params.address);
      if (!address.success) {
        return reply.code(400).send({ error: 'invalid_wallet_address' });
      }

      if (!options.walletObservation) {
        return reply.code(503).send({ error: 'network_not_configured' });
      }

      try {
        const holdings = walletHoldingsResponseSchema.parse(
          await options.walletObservation.getHoldings(address.data)
        );
        if (holdings.address.toLowerCase() !== address.data.toLowerCase()) {
          throw new Error('Holdings response does not match the request.');
        }
        return holdings;
      } catch {
        return reply.code(503).send({ error: 'holdings_unavailable' });
      }
    }
  );

  app.get<{ Params: { transactionHash: string } }>(
    '/receipts/:transactionHash',
    async (request, reply) => {
      const transactionHash = transactionHashSchema.safeParse(
        request.params.transactionHash
      );
      if (!transactionHash.success) {
        return reply.code(400).send({ error: 'invalid_transaction_hash' });
      }

      if (!options.receiptObservation) {
        return reply.code(503).send({ error: 'network_not_configured' });
      }

      try {
        const receipt = await options.receiptObservation.getReceipt(
          transactionHash.data
        );
        if (!receipt) {
          return reply.code(404).send({ error: 'receipt_not_found' });
        }
        const parsedReceipt = receiptResponseSchema.parse(receipt);
        if (
          parsedReceipt.transactionHash.toLowerCase() !==
          transactionHash.data.toLowerCase()
        ) {
          throw new Error('Receipt response does not match the request.');
        }
        return parsedReceipt;
      } catch {
        return reply.code(503).send({ error: 'receipt_unavailable' });
      }
    }
  );

  return app;
}
