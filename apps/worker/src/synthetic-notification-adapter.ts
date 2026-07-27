import {
  notificationEnvelopeSchema,
  syntheticDeliveryReceiptSchema,
  type NotificationEnvelope,
  type SyntheticDeliveryReceipt
} from '@project-dino/contracts';

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export class SyntheticNotificationDeliveryAdapter {
  readonly #deliveries = new Map<string, SyntheticDeliveryReceipt>();

  public constructor(
    private readonly options: { clock: () => Date } = {
      clock: () => new Date()
    }
  ) {}

  public deliver(
    input: NotificationEnvelope
  ): Promise<SyntheticDeliveryReceipt> {
    return new Promise((resolve) => {
      const envelope = notificationEnvelopeSchema.parse(input);
      const existing = this.#deliveries.get(envelope.id);
      if (existing) {
        resolve(existing);
        return;
      }

      const deliveredAt = this.options.clock();
      if (
        !(deliveredAt instanceof Date) ||
        !Number.isFinite(deliveredAt.getTime())
      ) {
        throw new Error('Synthetic notification delivery time is invalid.');
      }

      const receipt = deepFreeze(
        syntheticDeliveryReceiptSchema.parse({
          notificationId: envelope.id,
          status: 'delivered',
          deliveredAt: deliveredAt.toISOString()
        })
      );
      this.#deliveries.set(envelope.id, receipt);
      resolve(receipt);
    });
  }

  public deliveries(): readonly SyntheticDeliveryReceipt[] {
    return Object.freeze([...this.#deliveries.values()]);
  }
}
