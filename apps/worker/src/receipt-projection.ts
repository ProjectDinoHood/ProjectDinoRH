import {
  receiptResponseSchema,
  type ReceiptResponse
} from '@project-dino/contracts';
import {
  chainEventProjectionSchema,
  type ChainEventProjection
} from '@project-dino/database';

export type DecodedReceiptDeltas = Pick<
  ReceiptResponse,
  'assetDeltas' | 'paymentDeltas' | 'policyReferenceId'
>;

export interface ReceiptDeltaDecoderPort {
  decode(
    events: readonly ChainEventProjection[]
  ): Promise<DecodedReceiptDeltas>;
}

export interface PublicReceiptPersistencePort {
  upsert(receipt: ReceiptResponse, evidenceFinalizedAt: string): Promise<void>;
}

export interface ProjectFinalReceiptInput {
  decoder: ReceiptDeltaDecoderPort;
  events: readonly ChainEventProjection[];
  repository: PublicReceiptPersistencePort;
}

function latestObservation(events: readonly ChainEventProjection[]): string {
  return events.reduce(
    (latest, event) =>
      Date.parse(event.observedAt) > Date.parse(latest)
        ? event.observedAt
        : latest,
    events[0]!.observedAt
  );
}

function latestFinalization(events: readonly ChainEventProjection[]): string {
  return events.reduce((latest, event) => {
    if (!event.finalizedAt) {
      throw new Error('Receipt requires finalized canonical events.');
    }
    return Date.parse(event.finalizedAt) > Date.parse(latest)
      ? event.finalizedAt
      : latest;
  }, events[0]!.finalizedAt!);
}

export async function projectFinalReceipt(
  input: ProjectFinalReceiptInput
): Promise<ReceiptResponse> {
  if (input.events.length < 1 || input.events.length > 10_000) {
    throw new Error('Receipt event count is invalid.');
  }
  const events = input.events.map((event) =>
    chainEventProjectionSchema.parse(event)
  );
  const first = events[0]!;
  for (const event of events) {
    if (event.finality !== 'final' || event.finalizedAt === null) {
      throw new Error('Receipt requires finalized canonical events.');
    }
    if (
      event.networkId !== first.networkId ||
      event.transactionHash.toLowerCase() !==
        first.transactionHash.toLowerCase() ||
      event.blockNumber !== first.blockNumber ||
      event.blockHash.toLowerCase() !== first.blockHash.toLowerCase()
    ) {
      throw new Error(
        'Receipt events do not share canonical transaction evidence.'
      );
    }
  }

  const decoded = await input.decoder.decode(
    [...events].sort((left, right) => left.logIndex - right.logIndex)
  );
  if (decoded.assetDeltas.length + decoded.paymentDeltas.length < 1) {
    throw new Error('Receipt requires at least one explicit delta.');
  }
  const receipt = receiptResponseSchema.parse({
    transactionHash: first.transactionHash,
    network: {
      name: 'Robinhood Chain',
      chainId: 4663,
      gasAsset: 'ETH'
    },
    status: 'final',
    blockNumber: first.blockNumber,
    blockHash: first.blockHash,
    assetDeltas: decoded.assetDeltas,
    paymentDeltas: decoded.paymentDeltas,
    policyReferenceId: decoded.policyReferenceId,
    recordStatus: 'not_configured',
    source: 'observed_onchain',
    observedAt: latestObservation(events)
  });
  await input.repository.upsert(receipt, latestFinalization(events));
  return receipt;
}
