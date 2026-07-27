import { describe, expect, it } from 'vitest';
import { reconcileTransferRecord } from './transfer-record-reconciliation.js';

const onchainEffect = {
  transactionHash: `0x${'a'.repeat(64)}`,
  blockNumber: '100',
  blockHash: `0x${'b'.repeat(64)}`,
  chainId: 4663,
  authorizationId: 'authorization:synthetic:reconciliation:1',
  recordkeeperRef: 'recordkeeper:synthetic:reconciliation:1',
  asset: '0x0000000000000000000000000000000000000001',
  sender: '0x0000000000000000000000000000000000000002',
  recipient: '0x0000000000000000000000000000000000000003',
  amount: '1000000',
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

const recordEffect = {
  transactionHash: onchainEffect.transactionHash,
  authorizationId: onchainEffect.authorizationId,
  recordkeeperRef: onchainEffect.recordkeeperRef,
  asset: onchainEffect.asset,
  sender: onchainEffect.sender,
  recipient: onchainEffect.recipient,
  amount: onchainEffect.amount,
  mode: 'local_synthetic',
  productionEnabled: false
} as const;

function reconcile(overrides: Readonly<Record<string, unknown>> = {}) {
  return reconcileTransferRecord({ onchainEffect, recordEffect, ...overrides });
}

describe('transfer record reconciliation', () => {
  it('matches one exact finalized on-chain and record effect', () => {
    expect(reconcile()).toEqual({ status: 'matched' });
  });

  it('returns unavailable when record evidence is absent', () => {
    expect(reconcile({ recordEffect: null })).toEqual({
      status: 'unavailable'
    });
  });

  it('returns mismatched for a valid different record effect', () => {
    expect(
      reconcile({ recordEffect: { ...recordEffect, amount: '1000001' } })
    ).toEqual({ status: 'mismatched' });
  });

  it.each([
    ['transaction hash', { transactionHash: `0x${'c'.repeat(64)}` }],
    ['authorization ID', { authorizationId: 'authorization:synthetic:other' }],
    [
      'recordkeeper reference',
      { recordkeeperRef: 'recordkeeper:synthetic:other' }
    ],
    ['asset', { asset: '0x0000000000000000000000000000000000000004' }],
    ['sender', { sender: '0x0000000000000000000000000000000000000004' }],
    ['recipient', { recipient: '0x0000000000000000000000000000000000000004' }],
    ['amount', { amount: '999999' }]
  ] as const)('returns mismatched for a different %s', (_name, changed) => {
    expect(
      reconcile({ recordEffect: { ...recordEffect, ...changed } })
    ).toEqual({
      status: 'mismatched'
    });
  });

  it.each([
    ['outer request', { onchainEffect }],
    ['extra outer field', { onchainEffect, recordEffect, extra: true }],
    ['on-chain effect', { onchainEffect: null, recordEffect }],
    ['record effect', { onchainEffect, recordEffect: false }],
    [
      'extra on-chain field',
      { onchainEffect: { ...onchainEffect, extra: true }, recordEffect }
    ],
    [
      'extra record field',
      { onchainEffect, recordEffect: { ...recordEffect, extra: true } }
    ],
    [
      'non-final transaction hash',
      {
        onchainEffect: { ...onchainEffect, transactionHash: '0x1234' },
        recordEffect
      }
    ],
    [
      'non-final block hash',
      { onchainEffect: { ...onchainEffect, blockHash: '0x1234' }, recordEffect }
    ],
    [
      'non-canonical block number',
      { onchainEffect: { ...onchainEffect, blockNumber: '0100' }, recordEffect }
    ],
    [
      'wrong chain',
      { onchainEffect: { ...onchainEffect, chainId: 1 }, recordEffect }
    ],
    [
      'uppercase address',
      {
        onchainEffect: {
          ...onchainEffect,
          sender: onchainEffect.sender.toUpperCase()
        },
        recordEffect
      }
    ],
    [
      'zero address',
      {
        onchainEffect: {
          ...onchainEffect,
          asset: '0x0000000000000000000000000000000000000000'
        },
        recordEffect
      }
    ],
    [
      'zero amount',
      { onchainEffect: { ...onchainEffect, amount: '0' }, recordEffect }
    ],
    [
      'signed amount',
      { onchainEffect: { ...onchainEffect, amount: '-1000000' }, recordEffect }
    ],
    [
      'invalid public identifier',
      {
        onchainEffect,
        recordEffect: { ...recordEffect, authorizationId: 'invalid identifier' }
      }
    ],
    [
      'invalid mode',
      {
        onchainEffect: { ...onchainEffect, mode: 'production' },
        recordEffect
      }
    ],
    [
      'missing record amount',
      {
        onchainEffect,
        recordEffect: Object.fromEntries(
          Object.entries(recordEffect).filter(([key]) => key !== 'amount')
        )
      }
    ],
    [
      'production on-chain marker',
      {
        onchainEffect: { ...onchainEffect, productionEnabled: true },
        recordEffect
      }
    ],
    [
      'production record marker',
      {
        onchainEffect,
        recordEffect: { ...recordEffect, productionEnabled: true }
      }
    ]
  ] as const)('returns unavailable for malformed %s', (_name, input) => {
    expect(reconcileTransferRecord(input)).toEqual({ status: 'unavailable' });
  });

  it('prefers unavailable when malformed evidence also differs', () => {
    expect(
      reconcile({
        recordEffect: {
          ...recordEffect,
          amount: '-1',
          sender: onchainEffect.recipient
        }
      })
    ).toEqual({ status: 'unavailable' });
  });

  it.each(['onchainEffect', 'recordEffect'] as const)(
    'contains a hostile %s getter',
    (field) => {
      let getterCalls = 0;
      const hostile = Object.defineProperty({}, 'transactionHash', {
        enumerable: true,
        get() {
          getterCalls += 1;
          throw new Error('secret evidence');
        }
      });
      const input = { onchainEffect, recordEffect, [field]: hostile };

      expect(reconcileTransferRecord(input)).toEqual({ status: 'unavailable' });
      expect(getterCalls).toBe(0);
    }
  );

  it.each(['onchainEffect', 'recordEffect'] as const)(
    'does not invoke a getter nested in a %s scalar value',
    (field) => {
      let getterCalls = 0;
      const hostileScalar = Object.defineProperty({}, 'secret', {
        enumerable: true,
        get() {
          getterCalls += 1;
          return 'secret evidence';
        }
      });
      const effect = {
        ...(field === 'onchainEffect' ? onchainEffect : recordEffect),
        transactionHash: hostileScalar
      };

      expect(
        reconcileTransferRecord({
          onchainEffect: field === 'onchainEffect' ? effect : onchainEffect,
          recordEffect: field === 'recordEffect' ? effect : recordEffect
        })
      ).toEqual({ status: 'unavailable' });
      expect(getterCalls).toBe(0);
    }
  );

  it.each(['outer', 'on-chain', 'record'] as const)(
    'rejects a symbol key on the %s object',
    (target) => {
      const secret = Symbol('secret');
      const outer: Record<PropertyKey, unknown> = {
        onchainEffect,
        recordEffect
      };
      const chain: Record<PropertyKey, unknown> = { ...onchainEffect };
      const record: Record<PropertyKey, unknown> = { ...recordEffect };
      if (target === 'outer') outer[secret] = 'hidden';
      if (target === 'on-chain') chain[secret] = 'hidden';
      if (target === 'record') record[secret] = 'hidden';

      expect(
        reconcileTransferRecord({
          ...outer,
          onchainEffect: target === 'on-chain' ? chain : outer.onchainEffect,
          recordEffect: target === 'record' ? record : outer.recordEffect
        })
      ).toEqual({ status: 'unavailable' });
    }
  );

  it.each(['outer', 'on-chain', 'record'] as const)(
    'rejects a transparent proxy around the %s object',
    (target) => {
      const outer = { onchainEffect, recordEffect };
      expect(
        reconcileTransferRecord(
          target === 'outer'
            ? new Proxy(outer, {})
            : {
                onchainEffect:
                  target === 'on-chain'
                    ? new Proxy({ ...onchainEffect }, {})
                    : onchainEffect,
                recordEffect:
                  target === 'record'
                    ? new Proxy({ ...recordEffect }, {})
                    : recordEffect
              }
        )
      ).toEqual({ status: 'unavailable' });
    }
  );

  it('returns fresh frozen flat value-free results', () => {
    const first = reconcile();
    const second = reconcile();

    expect(first).not.toBe(second);
    expect(Reflect.ownKeys(first)).toEqual(['status']);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Reflect.set(first, 'status', 'mismatched')).toBe(false);
    expect(first).toEqual({ status: 'matched' });
  });

  it('does not mutate, freeze, or retain caller inputs', () => {
    const mutableOnchain: Record<string, unknown> = { ...onchainEffect };
    const mutableRecord: Record<string, unknown> = { ...recordEffect };
    const input = {
      onchainEffect: mutableOnchain,
      recordEffect: mutableRecord
    };
    const before = structuredClone(input);

    const result = reconcileTransferRecord(input);

    expect(input).toEqual(before);
    expect(Object.isFrozen(input)).toBe(false);
    expect(Object.isFrozen(mutableOnchain)).toBe(false);
    expect(Object.isFrozen(mutableRecord)).toBe(false);
    mutableOnchain.amount = '2000000';
    mutableRecord.amount = '2000000';
    expect(result).toEqual({ status: 'matched' });
  });
});
