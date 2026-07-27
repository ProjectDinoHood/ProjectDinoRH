import type {
  AlertAcknowledgement,
  AlertAcknowledgementCommand,
  AssetHistoryEvent,
  AssetsResponse,
  AssetSummary,
  NetworkStatus,
  OperationalAlert,
  PublicDocument,
  ReceiptResponse,
  WalletHoldingsResponse
} from '@project-dino/contracts';
import type { FastifyRequest } from 'fastify';

export interface AuthenticatedOperator {
  actorRef: string;
}

export interface OperatorAuthenticator {
  authenticate(request: FastifyRequest): Promise<AuthenticatedOperator | null>;
}

export interface AlertAcknowledgementPort {
  acknowledge(
    input: AlertAcknowledgementCommand
  ): Promise<AlertAcknowledgement>;
}

export interface PublicHistoryPort {
  listForAsset(input: {
    assetId: string;
    limit: number;
  }): Promise<AssetHistoryEvent[]>;
}

export interface PublicStatePort {
  findAsset(assetId: string): Promise<AssetSummary | null>;
  getNetworkStatus(): Promise<NetworkStatus>;
  listAssets(): Promise<AssetsResponse>;
}

export interface NetworkStatusPort {
  getNetworkStatus(): Promise<NetworkStatus>;
}

export interface PublicAlertPort {
  listOpen(input: {
    assetId?: string;
    limit: number;
  }): Promise<OperationalAlert[]>;
}

export interface WalletObservationPort {
  getHoldings(address: string): Promise<WalletHoldingsResponse>;
}

export interface PublicDocumentPort {
  listForAsset(input: {
    assetId: string;
    limit: number;
  }): Promise<PublicDocument[]>;
}

export interface ReceiptObservationPort {
  getReceipt(transactionHash: string): Promise<ReceiptResponse | null>;
}
