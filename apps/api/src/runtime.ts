import type { ServerConfig } from '@project-dino/config';
import {
  connectAssetHistoryRepository,
  connectAlertRepository,
  connectPublicDocumentRepository,
  connectPublicStateRepository,
  connectReceiptRepository
} from '@project-dino/database';
import type { FastifyServerOptions } from 'fastify';
import { buildApp } from './app.js';
import type { EconomicRuntime } from './economic-runtime.js';
import { createLoggerOptions } from './logging.js';
import type {
  PublicAlertPort,
  PublicDocumentPort,
  PublicHistoryPort,
  PublicStatePort,
  ReceiptObservationPort
} from './ports.js';
import type { RobinhoodStockTokenCatalogPort } from './robinhood-stock-token-routes.js';
import type { IntelligencePort } from './intelligence-routes.js';
import type { UniswapAnalyticsPort } from './uniswap-analytics.js';
import type { UniswapPermissionPort } from './uniswap-permission-routes.js';

export interface PublicAlertConnection {
  close(): Promise<void>;
  repository: PublicAlertPort;
}

export interface PublicDocumentConnection {
  close(): Promise<void>;
  repository: PublicDocumentPort;
}

export interface PublicHistoryConnection {
  close(): Promise<void>;
  repository: PublicHistoryPort;
}

export interface PublicReceiptConnection {
  close(): Promise<void>;
  repository: ReceiptObservationPort;
}

export interface PublicStateConnection {
  close(): Promise<void>;
  repository: PublicStatePort;
}

export interface RuntimeDependencies {
  connectAlerts?: (databaseUrl: string) => PublicAlertConnection;
  connectPublicDocuments?: (databaseUrl: string) => PublicDocumentConnection;
  connectPublicHistory?: (databaseUrl: string) => PublicHistoryConnection;
  connectReceipts?: (databaseUrl: string) => PublicReceiptConnection;
  connectPublicState?: (databaseUrl: string) => PublicStateConnection;
  economic?: EconomicRuntime;
  intelligence?: IntelligencePort;
  uniswapPermissions?: UniswapPermissionPort;
  logger?: FastifyServerOptions['logger'];
  robinhoodStockTokens?: RobinhoodStockTokenCatalogPort;
  uniswapAnalytics?: UniswapAnalyticsPort;
}

function closeAfterInitializationFailure(
  connection:
    | PublicAlertConnection
    | PublicDocumentConnection
    | PublicHistoryConnection
    | PublicReceiptConnection
    | PublicStateConnection
    | undefined
): Promise<void> {
  try {
    return connection?.close() ?? Promise.resolve();
  } catch {
    return Promise.resolve();
  }
}

export function createApiRuntime(
  config: ServerConfig,
  dependencies: RuntimeDependencies = {}
) {
  const databaseUrl = config.OBSERVE_MAINNET_ENABLED
    ? config.PRODUCTION_READ?.databaseUrl
    : undefined;
  let alertConnection: PublicAlertConnection | undefined;
  let documentConnection: PublicDocumentConnection | undefined;
  let historyConnection: PublicHistoryConnection | undefined;
  let receiptConnection: PublicReceiptConnection | undefined;
  let publicStateConnection: PublicStateConnection | undefined;
  let app: ReturnType<typeof buildApp>;

  try {
    if (
      dependencies.economic?.state === 'entry_and_exit' &&
      (config.NODE_ENV === 'production' ||
        dependencies.economic.nodeEnvironment === 'production') &&
      dependencies.economic.mode !== 'uniswap_live'
    ) {
      throw new Error('Economic entry runtime is not production-enabled.');
    }
    if (config.OBSERVE_MAINNET_ENABLED && !databaseUrl) {
      throw new Error('Production read configuration is missing.');
    }
    if (databaseUrl) {
      documentConnection = (
        dependencies.connectPublicDocuments ?? connectPublicDocumentRepository
      )(databaseUrl);
      historyConnection = (
        dependencies.connectPublicHistory ?? connectAssetHistoryRepository
      )(databaseUrl);
      alertConnection = (dependencies.connectAlerts ?? connectAlertRepository)(
        databaseUrl
      );
      receiptConnection = (
        dependencies.connectReceipts ?? connectReceiptRepository
      )(databaseUrl);
      publicStateConnection = (
        dependencies.connectPublicState ?? connectPublicStateRepository
      )(databaseUrl);
    }
    app = buildApp({
      logger: dependencies.logger ?? createLoggerOptions(config.LOG_LEVEL),
      operationsSecurityPolicy: config.OPERATIONS_SECURITY,
      ...(dependencies.intelligence
        ? { intelligence: dependencies.intelligence }
        : {}),
      ...(dependencies.uniswapPermissions
        ? { uniswapPermissions: dependencies.uniswapPermissions }
        : {}),
      ...(dependencies.robinhoodStockTokens
        ? { robinhoodStockTokens: dependencies.robinhoodStockTokens }
        : {}),
      ...(dependencies.uniswapAnalytics
        ? { uniswapAnalytics: dependencies.uniswapAnalytics }
        : {}),
      ...(documentConnection
        ? { publicDocuments: documentConnection.repository }
        : {}),
      ...(historyConnection
        ? { publicHistory: historyConnection.repository }
        : {}),
      ...(alertConnection ? { publicAlerts: alertConnection.repository } : {}),
      ...(receiptConnection
        ? { receiptObservation: receiptConnection.repository }
        : dependencies.economic?.state === 'entry_and_exit'
          ? { receiptObservation: dependencies.economic.receiptObservation }
          : {}),
      ...(publicStateConnection
        ? { publicState: publicStateConnection.repository }
        : {}),
      ...(!publicStateConnection &&
      dependencies.economic?.state === 'entry_and_exit' &&
      dependencies.economic.networkStatus
        ? { networkStatus: dependencies.economic.networkStatus }
        : {}),
      ...(dependencies.economic?.state === 'entry_and_exit'
        ? { economic: dependencies.economic.routes }
        : {})
    });
  } catch {
    void Promise.allSettled([
      closeAfterInitializationFailure(documentConnection),
      closeAfterInitializationFailure(historyConnection),
      closeAfterInitializationFailure(alertConnection),
      closeAfterInitializationFailure(receiptConnection),
      closeAfterInitializationFailure(publicStateConnection)
    ]);
    throw new Error('API runtime initialization failed.');
  }

  if (
    documentConnection ||
    historyConnection ||
    alertConnection ||
    receiptConnection ||
    publicStateConnection
  ) {
    app.addHook('onClose', async () => {
      await Promise.all([
        documentConnection?.close(),
        historyConnection?.close(),
        alertConnection?.close(),
        receiptConnection?.close(),
        publicStateConnection?.close()
      ]);
    });
  }

  return app;
}
