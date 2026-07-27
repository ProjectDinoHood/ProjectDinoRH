import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createPublicVerificationTimeline,
  createPublicVerificationTimelineEntry,
  publicVerificationTimelineEntrySchema,
  publicVerificationTimelineSchema
} from './public-verification-history.js';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingChallenge,
  createPublicFindingCorrection,
  createPublicFindingModerationSignal,
  createPublicFindingResponse
} from './public-verification.js';

function openFinding(source = 'terms-v1', digest = 'a') {
  return createPublicFinding({
    submitterRef: 'submitter:pseudonymous',
    type: 'source_conflict',
    summaryCode: 'conflicting_public_source',
    policyVersion: '1.0.0',
    state: 'open',
    openedAt: '2026-07-18T00:00:00.000Z',
    evidence: [
      createPublicEvidence({
        category: 'public_document',
        sourceRef: `document:${source}`,
        digest: digest.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      })
    ]
  });
}

function relatedRecords(finding: ReturnType<typeof openFinding>) {
  const response = createPublicFindingResponse({
    finding,
    responderRef: 'responder:opaque',
    kind: 'acknowledgement',
    policyVersion: '1.0.0',
    respondedAt: '2026-07-18T01:00:00.000Z',
    evidence: finding.evidence
  });
  const replacementEvidence = createPublicEvidence({
    category: 'public_document',
    sourceRef: 'document:terms-v2',
    digest: 'b'.repeat(64),
    publishedAt: '2026-07-18T02:00:00.000Z'
  });
  const correction = createPublicFindingCorrection({
    finding,
    proposerRef: 'proposer:opaque',
    policyVersion: '1.0.0',
    proposedAt: '2026-07-18T02:00:00.000Z',
    replacesEvidenceIds: [finding.evidence[0]!.id],
    replacementEvidence: [replacementEvidence]
  });
  const challengeEvidence = createPublicEvidence({
    category: 'signed_manifest',
    sourceRef: 'manifest:challenge-v1',
    digest: 'c'.repeat(64),
    publishedAt: '2026-07-18T03:00:00.000Z'
  });
  const challenge = createPublicFindingChallenge({
    finding,
    challengerRef: 'challenger:opaque',
    reasonCode: 'conflicting_public_evidence',
    policyVersion: '1.0.0',
    challengedAt: '2026-07-18T03:00:00.000Z',
    evidence: [challengeEvidence]
  });
  const moderationSignal = createPublicFindingModerationSignal({
    finding,
    reporterRef: 'reporter:opaque',
    reasonCode: 'manipulation_indicator',
    policyVersion: '1.0.0',
    signaledAt: '2026-07-18T04:00:00.000Z',
    targetEvidenceIds: [finding.evidence[0]!.id]
  });

  return { response, correction, challenge, moderationSignal };
}

function timelineEntries(finding: ReturnType<typeof openFinding>) {
  const records = relatedRecords(finding);
  return [
    createPublicVerificationTimelineEntry({ finding, record: finding }),
    createPublicVerificationTimelineEntry({
      finding,
      record: records.response
    }),
    createPublicVerificationTimelineEntry({
      finding,
      record: records.correction
    }),
    createPublicVerificationTimelineEntry({
      finding,
      record: records.challenge
    }),
    createPublicVerificationTimelineEntry({
      finding,
      record: records.moderationSignal
    })
  ];
}

function hash(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function rehashEntry(
  entry: ReturnType<typeof createPublicVerificationTimelineEntry>,
  changes: Partial<
    Omit<
      ReturnType<typeof createPublicVerificationTimelineEntry>,
      'id' | 'entryHash'
    >
  >
) {
  const { id: ignoredId, entryHash: ignoredHash, ...original } = entry;
  void ignoredId;
  void ignoredHash;
  const content = { ...original, ...changes };
  const id = `timeline-entry:${hash(content)}`;
  return publicVerificationTimelineEntrySchema.parse({
    id,
    ...content,
    entryHash: hash({ id, ...content })
  });
}

describe('public verification timeline entries', () => {
  it('derives all five bounded event kinds from validated source records', () => {
    const finding = openFinding();
    const { response, correction, challenge, moderationSignal } =
      relatedRecords(finding);
    const cases = [
      {
        record: finding,
        kind: 'finding_opened',
        occurredAt: finding.openedAt,
        sourceRecordHash: finding.evidenceHash
      },
      {
        record: response,
        kind: 'response_recorded',
        occurredAt: response.respondedAt,
        sourceRecordHash: response.evidenceHash
      },
      {
        record: correction,
        kind: 'correction_proposed',
        occurredAt: correction.proposedAt,
        sourceRecordHash: correction.evidenceHash
      },
      {
        record: challenge,
        kind: 'challenge_recorded',
        occurredAt: challenge.challengedAt,
        sourceRecordHash: challenge.evidenceHash
      },
      {
        record: moderationSignal,
        kind: 'moderation_signal_recorded',
        occurredAt: moderationSignal.signaledAt,
        sourceRecordHash: moderationSignal.signalHash
      }
    ] as const;

    for (const expected of cases) {
      const entry = createPublicVerificationTimelineEntry({
        finding,
        record: expected.record
      });

      expect(entry).toMatchObject({
        findingId: finding.id,
        kind: expected.kind,
        sourceRecordId: expected.record.id,
        sourceRecordHash: expected.sourceRecordHash,
        policyVersion: expected.record.policyVersion,
        occurredAt: expected.occurredAt
      });
      expect(entry.id).toMatch(/^timeline-entry:[a-f0-9]{64}$/);
      expect(publicVerificationTimelineEntrySchema.parse(entry)).toEqual(entry);
    }
  });

  it('creates deterministic detached and frozen minimal entries', () => {
    const finding = openFinding();
    const callerRecord = {
      ...relatedRecords(finding).response,
      evidence: finding.evidence.map((item) => ({ ...item }))
    };
    const entry = createPublicVerificationTimelineEntry({
      finding,
      record: callerRecord
    });

    callerRecord.responderRef = 'responder:changed';

    expect(entry).toEqual(
      createPublicVerificationTimelineEntry({
        finding,
        record: relatedRecords(finding).response
      })
    );
    expect(Object.isFrozen(entry)).toBe(true);
    expect(Object.keys(entry).sort()).toEqual(
      [
        'entryHash',
        'findingId',
        'id',
        'kind',
        'occurredAt',
        'policyVersion',
        'sourceRecordHash',
        'sourceRecordId'
      ].sort()
    );
  });

  it('rejects draft and tampered findings', () => {
    const open = openFinding();
    const draft = createPublicFinding({
      submitterRef: open.submitterRef,
      type: open.type,
      summaryCode: open.summaryCode,
      policyVersion: open.policyVersion,
      state: 'draft',
      openedAt: open.openedAt,
      evidence: open.evidence
    });

    expect(() =>
      createPublicVerificationTimelineEntry({ finding: draft, record: draft })
    ).toThrow('Timeline entries require an open public finding.');
    expect(() =>
      createPublicVerificationTimelineEntry({
        finding: { ...open, evidenceHash: '0'.repeat(64) },
        record: open
      })
    ).toThrow('Public finding hash does not match its fields.');
  });

  it('rejects cross-finding source records', () => {
    const finding = openFinding();
    const foreignFinding = openFinding('foreign-v1', 'f');
    const response = relatedRecords(finding).response;

    expect(() =>
      createPublicVerificationTimelineEntry({
        finding: foreignFinding,
        record: finding
      })
    ).toThrow('Timeline source record must belong to the public finding.');
    expect(() =>
      createPublicVerificationTimelineEntry({
        finding: foreignFinding,
        record: response
      })
    ).toThrow('Timeline source record must belong to the public finding.');
  });

  it('rejects tampered source records before deriving an entry', () => {
    const finding = openFinding();
    const response = relatedRecords(finding).response;

    expect(() =>
      createPublicVerificationTimelineEntry({
        finding,
        record: { ...response, evidenceHash: '0'.repeat(64) }
      })
    ).toThrow('Public finding response hash does not match its fields.');
  });

  it.each([
    ['kind', 'response_recorded'],
    ['occurredAt', '2026-07-18T05:00:00.000Z'],
    ['sourceRecordHash', '0'.repeat(64)],
    ['reporterRef', 'reporter:unverified'],
    ['statement', 'free-form report'],
    ['payload', { private: true }]
  ])('rejects caller-supplied timeline field %s', (field, value) => {
    const finding = openFinding();

    expect(() =>
      createPublicVerificationTimelineEntry({
        finding,
        record: finding,
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects altered persisted timeline entries', () => {
    const finding = openFinding();
    const entry = createPublicVerificationTimelineEntry({
      finding,
      record: finding
    });

    expect(() =>
      publicVerificationTimelineEntrySchema.parse({
        ...entry,
        entryHash: '0'.repeat(64)
      })
    ).toThrow('Public verification timeline entry hash does not match.');
    expect(() =>
      publicVerificationTimelineEntrySchema.parse({
        ...entry,
        id: `timeline-entry:${'0'.repeat(64)}`
      })
    ).toThrow('Public verification timeline entry ID is invalid.');
    expect(() =>
      publicVerificationTimelineEntrySchema.parse({
        ...entry,
        occurredAt: '2026-07-18T05:30:00.000+05:30'
      })
    ).toThrow('Timeline entry timestamps must be canonical UTC.');
    expect(() =>
      publicVerificationTimelineEntrySchema.parse({
        ...entry,
        kind: 'response_recorded'
      })
    ).toThrow('Timeline entry source record ID does not match its kind.');
    expect(() =>
      publicVerificationTimelineEntrySchema.parse({
        ...entry,
        authority: 'resolver:unverified'
      })
    ).toThrow(/unrecognized key/i);
  });
});

describe('public verification timelines', () => {
  it('canonically orders complete entries and hashes the result', () => {
    const finding = openFinding();
    const entries = timelineEntries(finding);
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: [entries[4]!, entries[2]!, entries[0]!, entries[3]!, entries[1]!]
    });

    expect(timeline.schemaVersion).toBe('1.0.0');
    expect(timeline.findingId).toBe(finding.id);
    expect(timeline.entries.map((entry) => entry.kind)).toEqual([
      'finding_opened',
      'response_recorded',
      'correction_proposed',
      'challenge_recorded',
      'moderation_signal_recorded'
    ]);
    expect(timeline.timelineHash).toMatch(/^[a-f0-9]{64}$/);
    expect(publicVerificationTimelineSchema.parse(timeline)).toEqual(timeline);
  });

  it('is input-order independent, detached, and deeply frozen', () => {
    const finding = openFinding();
    const entries = timelineEntries(finding).map((entry) => ({ ...entry }));
    const forward = createPublicVerificationTimeline({
      findingId: finding.id,
      entries
    });
    const reverse = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: [...entries].reverse()
    });

    entries[1]!.policyVersion = '9.9.9';

    expect(reverse).toEqual(forward);
    expect(Object.keys(forward).sort()).toEqual(
      ['entries', 'findingId', 'schemaVersion', 'timelineHash'].sort()
    );
    expect(Object.isFrozen(forward)).toBe(true);
    expect(Object.isFrozen(forward.entries)).toBe(true);
    expect(forward.entries.every((entry) => Object.isFrozen(entry))).toBe(true);
    expect(forward.entries[1]!.policyVersion).toBe('1.0.0');
  });

  it('parses persisted timelines into detached and deeply frozen data', () => {
    const finding = openFinding();
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: timelineEntries(finding)
    });
    const persisted = {
      ...timeline,
      entries: timeline.entries.map((entry) => ({ ...entry }))
    };
    const callerEntries = persisted.entries;
    const callerOpening = persisted.entries[0]!;
    const parsed = publicVerificationTimelineSchema.parse(persisted);

    persisted.timelineHash = '0'.repeat(64);
    persisted.entries[0]!.policyVersion = '9.9.9';
    persisted.entries.pop();

    expect(parsed).toEqual(timeline);
    expect(parsed).not.toBe(persisted);
    expect(parsed.entries).not.toBe(callerEntries);
    expect(parsed.entries[0]).not.toBe(callerOpening);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.entries)).toBe(true);
    expect(parsed.entries.every((entry) => Object.isFrozen(entry))).toBe(true);
  });

  it('breaks equal timestamp ties by ID and preserves policy evolution', () => {
    const finding = openFinding();
    const opening = createPublicVerificationTimelineEntry({
      finding,
      record: finding
    });
    const records = relatedRecords(finding);
    const correction = createPublicVerificationTimelineEntry({
      finding,
      record: records.correction
    });
    const challenge = createPublicVerificationTimelineEntry({
      finding,
      record: createPublicFindingChallenge({
        finding,
        challengerRef: records.challenge.challengerRef,
        reasonCode: records.challenge.reasonCode,
        policyVersion: '1.1.0',
        challengedAt: records.correction.proposedAt,
        evidence: records.challenge.evidence
      })
    });
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: [challenge, opening, correction]
    });
    const tiedIds = [challenge.id, correction.id].sort();

    expect(timeline.entries.slice(1).map((entry) => entry.id)).toEqual(tiedIds);
    expect(timeline.entries.map((entry) => entry.policyVersion)).toContain(
      '1.1.0'
    );
  });

  it('matches the fixed timeline hash vector', () => {
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:vector-v1',
      digest: 'a'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'open',
      openedAt: '2026-07-18T00:00:00.000Z',
      evidence: [evidence]
    });
    const response = createPublicFindingResponse({
      finding,
      responderRef: 'responder:opaque',
      kind: 'acknowledgement',
      policyVersion: '1.1.0',
      respondedAt: '2026-07-18T01:00:00.000Z',
      evidence: finding.evidence
    });
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: [
        createPublicVerificationTimelineEntry({ finding, record: response }),
        createPublicVerificationTimelineEntry({ finding, record: finding })
      ]
    });

    expect(timeline.findingId).toBe(
      'finding:bd1db2eb006cd9c819cf501172a48de581fb7ecd4c0a4c9cdad2ae08a00133af'
    );
    expect(timeline.timelineHash).toBe(
      'ed4356fbe5f3f4f44e8b0198818269e40a7631d236010a91a52bb2627baa257e'
    );
  });

  it('rejects empty, foreign, and duplicate collections', () => {
    const finding = openFinding();
    const entries = timelineEntries(finding);
    const foreign = openFinding('foreign-v1', 'f');
    const foreignOpening = createPublicVerificationTimelineEntry({
      finding: foreign,
      record: foreign
    });
    const alternateSameSource = rehashEntry(entries[1]!, {
      sourceRecordHash: 'f'.repeat(64)
    });

    expect(() =>
      createPublicVerificationTimeline({ findingId: finding.id, entries: [] })
    ).toThrow();
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[0]!, foreignOpening]
      })
    ).toThrow('Timeline entries must belong to the public finding.');
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[0]!, entries[1]!, entries[1]!]
      })
    ).toThrow('Timeline entry IDs must be unique.');
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[0]!, entries[1]!, alternateSameSource]
      })
    ).toThrow('Timeline source record IDs must be unique.');
  });

  it('requires exactly one matching first finding-opened entry', () => {
    const finding = openFinding();
    const entries = timelineEntries(finding);
    const foreign = openFinding('opening-foreign-v1', 'd');
    const alternateOpening = rehashEntry(entries[0]!, {
      sourceRecordHash: 'e'.repeat(64)
    });
    const mismatchedOpening = rehashEntry(entries[0]!, {
      sourceRecordId: foreign.id
    });
    const earlyResponseRecord = createPublicFindingResponse({
      finding,
      responderRef: 'responder:early',
      kind: 'acknowledgement',
      policyVersion: '1.0.0',
      respondedAt: '2026-07-17T23:59:59.000Z',
      evidence: finding.evidence
    });
    const earlyResponse = createPublicVerificationTimelineEntry({
      finding,
      record: earlyResponseRecord
    });

    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[1]!]
      })
    ).toThrow('Timeline must contain exactly one finding-opened entry.');
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[0]!, alternateOpening]
      })
    ).toThrow('Timeline must contain exactly one finding-opened entry.');
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [mismatchedOpening]
      })
    ).toThrow('Timeline opening entry must reference the public finding.');
    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: [entries[0]!, earlyResponse]
      })
    ).toThrow('Timeline opening entry must be first.');
  });

  it('rejects noncanonical entry order with a matching hash', () => {
    const finding = openFinding();
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: timelineEntries(finding)
    });
    const content = {
      schemaVersion: timeline.schemaVersion,
      findingId: timeline.findingId,
      entries: [...timeline.entries].reverse()
    };
    const timelineHash = createHash('sha256')
      .update(JSON.stringify(content), 'utf8')
      .digest('hex');

    expect(() =>
      publicVerificationTimelineSchema.parse({ ...content, timelineHash })
    ).toThrow('Timeline entries must be in canonical order.');
  });

  it('rejects tampered persisted timelines', () => {
    const finding = openFinding();
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: timelineEntries(finding)
    });

    expect(() =>
      publicVerificationTimelineSchema.parse({
        ...timeline,
        timelineHash: '0'.repeat(64)
      })
    ).toThrow('Public verification timeline hash does not match.');
    expect(() =>
      publicVerificationTimelineSchema.parse({
        ...timeline,
        entries: [{ ...timeline.entries[0]!, entryHash: '0'.repeat(64) }]
      })
    ).toThrow('Public verification timeline entry hash does not match.');
    expect(() =>
      publicVerificationTimelineSchema.parse({
        ...timeline,
        authority: 'resolver:unverified'
      })
    ).toThrow(/unrecognized key/i);
  });

  it.each([
    ['schemaVersion', '9.9.9'],
    ['timelineHash', '0'.repeat(64)],
    ['cursor', 'timeline-cursor:opaque'],
    ['resolution', { outcome: 'accepted' }],
    ['payload', { private: true }]
  ])('rejects caller-supplied collection field %s', (field, value) => {
    const finding = openFinding();

    expect(() =>
      createPublicVerificationTimeline({
        findingId: finding.id,
        entries: timelineEntries(finding),
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });
});
