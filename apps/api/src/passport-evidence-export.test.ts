import { describe, expect, it } from 'vitest';
import type {
  AssetHistoryEvent,
  AssetSummary,
  OperationalAlert,
  PublicDocument
} from '@project-dino/contracts';
import { createPassportEvidenceExport } from './passport-evidence-export.js';

const asset: AssetSummary = {
  id: 'asset:synthetic',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  chainId: 31337,
  contractAddress: `0x${'1'.repeat(40)}`,
  status: 'observed',
  facts: []
};

function document(id: string, publishedAt: string): PublicDocument {
  return {
    id,
    assetId: asset.id,
    title: `Document ${id}`,
    version: '1',
    url: `https://issuer.example/${id}.pdf`,
    sha256: 'a'.repeat(64),
    publishedAt,
    source: 'declared_by_issuer',
    publisher: 'Synthetic issuer',
    rightsEvidenceId: `rights:${id}`
  };
}

function alert(
  id: string,
  severity: OperationalAlert['severity'],
  openedAt: string
): OperationalAlert {
  return {
    id,
    networkId: 'network:synthetic',
    assetId: asset.id,
    type: 'supply',
    severity,
    status: 'open',
    evidenceEventId: null,
    openedAt
  };
}

function history(
  id: string,
  blockNumber: string,
  logIndex: number
): AssetHistoryEvent {
  return {
    id,
    assetId: asset.id,
    transactionHash: `0x${id.at(-1)?.repeat(64) ?? 'b'.repeat(64)}`,
    blockNumber,
    logIndex,
    eventName: 'Transfer',
    finality: 'final',
    observedAt: '2026-07-16T00:00:00.000Z',
    finalizedAt: '2026-07-16T00:01:00.000Z',
    source: 'observed_onchain'
  };
}

describe('Passport evidence export composition', () => {
  it('sorts evidence deterministically without mutating provider arrays', () => {
    const documents = [
      document('document:b', '2026-07-15T00:00:00.000Z'),
      document('document:a', '2026-07-16T00:00:00.000Z')
    ];
    const alerts = [
      alert('alert:warning', 'warning', '2026-07-16T00:03:00.000Z'),
      alert('alert:critical', 'critical', '2026-07-16T00:02:00.000Z')
    ];
    const events = [history('event:b', '99', 1), history('event:a', '100', 0)];
    const originals = {
      documents: [...documents],
      alerts: [...alerts],
      history: [...events]
    };

    const output = createPassportEvidenceExport({
      asset,
      documents,
      alerts,
      history: events,
      generatedAt: new Date('2026-07-16T00:04:00.000Z')
    });

    expect(output.documents.map(({ id }) => id)).toEqual([
      'document:a',
      'document:b'
    ]);
    expect(output.alerts.map(({ id }) => id)).toEqual([
      'alert:critical',
      'alert:warning'
    ]);
    expect(output.history.map(({ id }) => id)).toEqual(['event:a', 'event:b']);
    expect({ documents, alerts, history: events }).toEqual(originals);
  });

  it('caps every provider collection at 100 records', () => {
    const output = createPassportEvidenceExport({
      asset,
      documents: Array.from({ length: 101 }, (_, index) =>
        document(
          `document:${String(index).padStart(3, '0')}`,
          '2026-07-16T00:00:00.000Z'
        )
      ),
      alerts: Array.from({ length: 101 }, (_, index) =>
        alert(
          `alert:${String(index).padStart(3, '0')}`,
          'warning',
          '2026-07-16T00:00:00.000Z'
        )
      ),
      history: Array.from({ length: 101 }, (_, index) =>
        history(`event:${String(index % 10)}`, String(index), index)
      ),
      generatedAt: new Date('2026-07-16T00:04:00.000Z')
    });

    expect(output.documents).toHaveLength(100);
    expect(output.alerts).toHaveLength(100);
    expect(output.history).toHaveLength(100);
  });

  it('rejects invalid time and cross-asset provider evidence', () => {
    expect(() =>
      createPassportEvidenceExport({
        asset,
        documents: [],
        alerts: [],
        history: [],
        generatedAt: new Date('invalid')
      })
    ).toThrow('Evidence export time is invalid.');
    expect(() =>
      createPassportEvidenceExport({
        asset,
        documents: [
          {
            ...document('document:a', '2026-07-16T00:00:00.000Z'),
            assetId: 'asset:other'
          }
        ],
        alerts: [],
        history: [],
        generatedAt: new Date('2026-07-16T00:04:00.000Z')
      })
    ).toThrow();
  });
});
