import { describe, expect, it } from 'vitest';
import {
  chainEventProjectionSchema,
  commitObservationBatchSchema,
  observationCursorSchema,
  rewindObservationCursorSchema
} from './observations.js';

const cursor = {
  networkId: 'network:synthetic',
  nextBlock: '101',
  anchorBlock: '100',
  anchorHash: `0x${'a'.repeat(64)}`,
  updatedAt: '2026-07-14T00:01:00.000Z'
};

const event = {
  id: 'event:synthetic:1',
  networkId: cursor.networkId,
  assetId: 'asset:synthetic',
  transactionHash: `0x${'1'.repeat(64)}`,
  blockNumber: '100',
  blockHash: cursor.anchorHash,
  logIndex: 0,
  eventName: 'Transfer',
  finality: 'final' as const,
  observedAt: '2026-07-14T00:00:00.000Z',
  finalizedAt: '2026-07-14T00:01:00.000Z'
};

describe('observation persistence contracts', () => {
  it('accepts genesis and canonically anchored cursors', () => {
    expect(observationCursorSchema.parse(cursor)).toEqual(cursor);
    expect(
      observationCursorSchema.parse({
        ...cursor,
        nextBlock: '0',
        anchorBlock: null,
        anchorHash: null
      })
    ).toMatchObject({ nextBlock: '0', anchorBlock: null, anchorHash: null });
  });

  it('rejects unpaired and non-adjacent cursor anchors', () => {
    expect(() =>
      observationCursorSchema.parse({ ...cursor, anchorHash: null })
    ).toThrow('Observation cursor anchor block and hash must be paired.');
    expect(() =>
      observationCursorSchema.parse({ ...cursor, anchorBlock: '99' })
    ).toThrow('Observation cursor anchor must precede the next block.');
  });

  it('requires coherent event finalization evidence', () => {
    expect(chainEventProjectionSchema.parse(event)).toEqual(event);
    expect(() =>
      chainEventProjectionSchema.parse({
        ...event,
        finality: 'pending',
        finalizedAt: event.finalizedAt
      })
    ).toThrow('Pending event cannot have a finalization time.');
    expect(() =>
      chainEventProjectionSchema.parse({
        ...event,
        finality: 'final',
        finalizedAt: null
      })
    ).toThrow('Final event requires a finalization time.');
  });

  it('binds committed events to the cursor network and block range', () => {
    const batch = {
      expectedNextBlock: '100',
      cursor,
      events: [event]
    };
    expect(commitObservationBatchSchema.parse(batch)).toEqual(batch);
    expect(() =>
      commitObservationBatchSchema.parse({
        ...batch,
        events: [{ ...event, blockNumber: '101' }]
      })
    ).toThrow('Observation event is outside the committed block range.');
    expect(() =>
      commitObservationBatchSchema.parse({
        ...batch,
        events: [{ ...event, networkId: 'network:other' }]
      })
    ).toThrow('Observation event network does not match the cursor.');
  });

  it('allows only explicit backward cursor movement for rewind', () => {
    expect(
      rewindObservationCursorSchema.parse({
        expectedNextBlock: '102',
        cursor
      })
    ).toMatchObject({ expectedNextBlock: '102' });
    expect(() =>
      rewindObservationCursorSchema.parse({
        expectedNextBlock: '101',
        cursor
      })
    ).toThrow('Observation rewind must move the cursor backward.');
  });
});
