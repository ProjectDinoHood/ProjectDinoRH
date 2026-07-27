import { describe, expect, it } from 'vitest';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingChallenge,
  createPublicFindingCorrection,
  createPublicFindingModerationSignal,
  createPublicFindingResponse,
  PublicFindingDuplicateDetector,
  publicEvidenceSchema,
  publicFindingChallengeSchema,
  publicFindingCorrectionSchema,
  publicFindingModerationSignalSchema,
  publicFindingResponseSchema,
  publicFindingSchema
} from './public-verification.js';

function openFinding() {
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
        sourceRef: 'document:terms-v1',
        digest: 'a'.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      })
    ]
  });
}

function openFindingWithTwoEvidenceRecords() {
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
        sourceRef: 'document:terms-v1',
        digest: 'a'.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      }),
      createPublicEvidence({
        category: 'signed_manifest',
        sourceRef: 'manifest:terms-v1',
        digest: 'b'.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      })
    ]
  });
}

describe('public verification contracts', () => {
  it('canonicalizes public evidence and creates a frozen deterministic finding', () => {
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v1',
      digest: 'a'.repeat(64),
      publishedAt: '2026-07-17T05:30:00.000+05:30'
    });
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'open',
      openedAt: '2026-07-17T05:30:00.000+05:30',
      evidence: [evidence]
    });

    expect(evidence.publishedAt).toBe('2026-07-17T00:00:00.000Z');
    expect(finding.openedAt).toBe('2026-07-17T00:00:00.000Z');
    expect(finding.id).toMatch(/^finding:[a-f0-9]{64}$/);
    expect(Object.isFrozen(finding)).toBe(true);
    expect(Object.isFrozen(finding.evidence)).toBe(true);
    expect(publicFindingSchema.parse(finding)).toEqual(finding);
  });

  it('uses deterministic lower-case SHA-256 identities', () => {
    const input = {
      category: 'chain_state' as const,
      sourceRef: 'chain:state-v1',
      digest: 'b'.repeat(64),
      publishedAt: new Date('2026-07-17T00:00:00.000Z')
    };

    expect(createPublicEvidence(input)).toEqual(
      createPublicEvidence({
        ...input,
        publishedAt: '2026-07-17T00:00:00.000Z'
      })
    );
  });

  it.each([
    ['url', 'https://private.example'],
    ['allegation', 'unbounded accusation'],
    ['email', 'person@example.test'],
    ['walletOwner', 'private person'],
    ['agreement', 'private agreement'],
    ['caseId', 'case:private'],
    ['payload', { raw: true }]
  ])('rejects prohibited finding field %s', (field, value) => {
    expect(() =>
      createPublicFinding({
        submitterRef: 'submitter:pseudonymous',
        type: 'source_conflict',
        summaryCode: 'conflicting_public_source',
        policyVersion: '1.0.0',
        state: 'draft',
        openedAt: '2026-07-17T00:00:00.000Z',
        evidence: [
          createPublicEvidence({
            category: 'public_document',
            sourceRef: 'document:terms-v1',
            digest: 'a'.repeat(64),
            publishedAt: '2026-07-17T00:00:00.000Z'
          })
        ],
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('accepts only public evidence categories and draft or open findings', () => {
    expect(() =>
      createPublicEvidence({
        category: 'private_document',
        sourceRef: 'document:private',
        digest: 'a'.repeat(64),
        publishedAt: '2026-07-17T00:00:00.000Z'
      })
    ).toThrow();
    expect(() =>
      createPublicFinding({
        submitterRef: 'submitter:pseudonymous',
        type: 'source_conflict',
        summaryCode: 'conflicting_public_source',
        policyVersion: '1.0.0',
        state: 'resolved',
        openedAt: '2026-07-17T00:00:00.000Z',
        evidence: []
      })
    ).toThrow();
  });

  it('rejects free-form allegations in place of summary codes', () => {
    expect(() =>
      createPublicFinding({
        submitterRef: 'submitter:pseudonymous',
        type: 'source_conflict',
        summaryCode: 'A public source says this person is ineligible.',
        policyVersion: '1.0.0',
        state: 'draft',
        openedAt: '2026-07-17T00:00:00.000Z',
        evidence: [
          createPublicEvidence({
            category: 'public_document',
            sourceRef: 'document:terms-v1',
            digest: 'a'.repeat(64),
            publishedAt: '2026-07-17T00:00:00.000Z'
          })
        ]
      })
    ).toThrow();
  });

  it('rejects unsupported eligibility summary codes', () => {
    expect(() =>
      createPublicFinding({
        submitterRef: 'submitter:pseudonymous',
        type: 'source_conflict',
        summaryCode: 'person_is_ineligible',
        policyVersion: '1.0.0',
        state: 'draft',
        openedAt: '2026-07-17T00:00:00.000Z',
        evidence: [
          createPublicEvidence({
            category: 'public_document',
            sourceRef: 'document:terms-v1',
            digest: 'a'.repeat(64),
            publishedAt: '2026-07-17T00:00:00.000Z'
          })
        ]
      })
    ).toThrow();
  });

  it('rejects non-canonical and altered persisted records', () => {
    const evidence = createPublicEvidence({
      category: 'signed_manifest',
      sourceRef: 'manifest:capability-v1',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-17T00:00:00.000Z'
    });
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'manifest_mismatch',
      summaryCode: 'manifest_digest_mismatch',
      policyVersion: '1.0.0',
      state: 'draft',
      openedAt: '2026-07-17T00:00:00.000Z',
      evidence: [evidence]
    });

    expect(() =>
      publicEvidenceSchema.parse({
        ...evidence,
        publishedAt: '2026-07-17T05:30:00.000+05:30'
      })
    ).toThrow('Public evidence timestamps must be canonical UTC.');
    expect(() =>
      publicFindingSchema.parse({ ...finding, evidenceHash: '0'.repeat(64) })
    ).toThrow('Public finding hash does not match its fields.');
    expect(() =>
      publicFindingSchema.parse({
        ...finding,
        evidence: [{ ...evidence, digest: 'd'.repeat(64) }]
      })
    ).toThrow();
  });
});

describe('public finding duplicate detector', () => {
  it('returns new then duplicate for exact canonical finding identity', () => {
    const detector = new PublicFindingDuplicateDetector();
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'open',
      openedAt: '2026-07-17T00:00:00.000Z',
      evidence: [
        createPublicEvidence({
          category: 'public_document',
          sourceRef: 'document:terms-v1',
          digest: 'a'.repeat(64),
          publishedAt: '2026-07-17T00:00:00.000Z'
        })
      ]
    });

    expect(detector.check(finding)).toEqual({ kind: 'new', finding });
    expect(detector.check({ ...finding })).toEqual({
      kind: 'duplicate',
      finding
    });
  });

  it('does not retain caller objects or prohibited input', () => {
    const detector = new PublicFindingDuplicateDetector();
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'manifest_mismatch',
      summaryCode: 'manifest_digest_mismatch',
      policyVersion: '1.0.0',
      state: 'draft',
      openedAt: '2026-07-17T00:00:00.000Z',
      evidence: [
        createPublicEvidence({
          category: 'signed_manifest',
          sourceRef: 'manifest:capability-v1',
          digest: 'b'.repeat(64),
          publishedAt: '2026-07-17T00:00:00.000Z'
        })
      ]
    });
    const callerOwnedEvidence = { ...finding.evidence[0] };
    const callerOwnedFinding = {
      ...finding,
      evidence: [callerOwnedEvidence]
    };

    const result = detector.check(callerOwnedFinding);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.finding).not.toBe(callerOwnedFinding);
    expect(result.finding.evidence).not.toBe(callerOwnedFinding.evidence);
    expect(result.finding.evidence[0]).not.toBe(callerOwnedEvidence);

    callerOwnedEvidence.sourceRef = 'manifest:capability-v2';

    const duplicate = detector.check(finding);
    expect(duplicate).toMatchObject({
      kind: 'duplicate',
      finding: {
        evidence: [{ sourceRef: 'manifest:capability-v1' }]
      }
    });
    expect(() =>
      detector.check({ ...finding, email: 'person@example.test' })
    ).toThrow();
  });

  it('keeps distinct valid finding identities separate', () => {
    const detector = new PublicFindingDuplicateDetector();
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v1',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-17T00:00:00.000Z'
    });
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'draft',
      openedAt: '2026-07-17T00:00:00.000Z',
      evidence: [evidence]
    });
    const changedFinding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'manifest_mismatch',
      summaryCode: 'manifest_digest_mismatch',
      policyVersion: '1.0.0',
      state: 'draft',
      openedAt: '2026-07-17T00:00:00.000Z',
      evidence: [evidence]
    });

    detector.check(finding);
    expect(detector.check(changedFinding)).toMatchObject({ kind: 'new' });
    expect(() =>
      detector.check({ ...finding, evidenceHash: 'f'.repeat(64) })
    ).toThrow();
    expect(() => detector.check({ ...finding, state: 'resolved' })).toThrow();
  });
});

describe('public finding responses', () => {
  it('creates a frozen deterministic response for an open finding', () => {
    const finding = openFinding();
    const response = createPublicFindingResponse({
      finding,
      responderRef: 'responder:opaque',
      kind: 'evidence_submission',
      policyVersion: '1.0.0',
      respondedAt: '2026-07-18T05:30:00.000+05:30',
      evidence: finding.evidence
    });

    expect(response).toEqual(
      createPublicFindingResponse({
        finding,
        responderRef: 'responder:opaque',
        kind: 'evidence_submission',
        policyVersion: '1.0.0',
        respondedAt: '2026-07-18T00:00:00.000Z',
        evidence: finding.evidence
      })
    );
    expect(response.findingId).toBe(finding.id);
    expect(response.id).toMatch(/^response:[a-f0-9]{64}$/);
    expect(response.respondedAt).toBe('2026-07-18T00:00:00.000Z');
    expect(Object.isFrozen(response)).toBe(true);
    expect(Object.isFrozen(response.evidence)).toBe(true);
    expect(publicFindingResponseSchema.parse(response)).toEqual(response);
  });

  it('rejects draft and tampered findings before creating a response', () => {
    const finding = openFinding();
    const draftFinding = createPublicFinding({
      submitterRef: finding.submitterRef,
      type: finding.type,
      summaryCode: finding.summaryCode,
      policyVersion: finding.policyVersion,
      state: 'draft',
      openedAt: finding.openedAt,
      evidence: finding.evidence
    });

    expect(() =>
      createPublicFindingResponse({
        finding: draftFinding,
        responderRef: 'responder:opaque',
        kind: 'acknowledgement',
        policyVersion: '1.0.0',
        respondedAt: '2026-07-18T00:00:00.000Z',
        evidence: finding.evidence
      })
    ).toThrow('Responses require an open public finding.');
    expect(() =>
      createPublicFindingResponse({
        finding: { ...finding, evidenceHash: '0'.repeat(64) },
        responderRef: 'responder:opaque',
        kind: 'acknowledgement',
        policyVersion: '1.0.0',
        respondedAt: '2026-07-18T00:00:00.000Z',
        evidence: finding.evidence
      })
    ).toThrow('Public finding hash does not match its fields.');
  });

  it.each([
    ['statement', 'free-form statement'],
    ['url', 'https://example.test'],
    ['issuerId', 'issuer:unverified'],
    ['email', 'person@example.test'],
    ['outcome', 'resolved'],
    ['payload', { private: true }]
  ])('rejects prohibited response field %s', (field, value) => {
    const finding = openFinding();

    expect(() =>
      createPublicFindingResponse({
        finding,
        responderRef: 'responder:opaque',
        kind: 'acknowledgement',
        policyVersion: '1.0.0',
        respondedAt: '2026-07-18T00:00:00.000Z',
        evidence: finding.evidence,
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects altered response records and does not retain caller-owned input', () => {
    const finding = openFinding();
    const callerOwnedEvidence = { ...finding.evidence[0] };
    const callerOwnedFinding = {
      ...finding,
      evidence: [{ ...finding.evidence[0] }]
    };
    const response = createPublicFindingResponse({
      finding: callerOwnedFinding,
      responderRef: 'responder:opaque',
      kind: 'evidence_submission',
      policyVersion: '1.0.0',
      respondedAt: '2026-07-18T00:00:00.000Z',
      evidence: [callerOwnedEvidence]
    });

    callerOwnedEvidence.sourceRef = 'document:terms-v2';

    expect(response.evidence).toMatchObject([
      { sourceRef: 'document:terms-v1' }
    ]);
    expect(() =>
      publicFindingResponseSchema.parse({
        ...response,
        evidenceHash: '0'.repeat(64)
      })
    ).toThrow('Public finding response hash does not match its fields.');
    expect(() =>
      publicFindingResponseSchema.parse({
        ...response,
        respondedAt: '2026-07-18T05:30:00.000+05:30'
      })
    ).toThrow('Public evidence timestamps must be canonical UTC.');
  });
});

describe('public finding corrections', () => {
  it('creates a frozen deterministic correction for an open finding', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const replacementEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v2',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const correction = createPublicFindingCorrection({
      finding,
      proposerRef: 'proposer:opaque',
      policyVersion: '1.0.0',
      proposedAt: '2026-07-18T05:30:00.000+05:30',
      replacesEvidenceIds: [finding.evidence[0]!.id],
      replacementEvidence: [replacementEvidence]
    });

    expect(correction.findingId).toBe(finding.id);
    expect(correction.proposedAt).toBe('2026-07-18T00:00:00.000Z');
    expect(correction.id).toMatch(/^correction:[a-f0-9]{64}$/);
    expect(Object.isFrozen(correction)).toBe(true);
    expect(Object.isFrozen(correction.replacementEvidence)).toBe(true);
    expect(publicFindingCorrectionSchema.parse(correction)).toEqual(correction);
  });

  it('rejects draft and tampered findings before creating a correction', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const replacementEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v2',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const draftFinding = createPublicFinding({
      submitterRef: finding.submitterRef,
      type: finding.type,
      summaryCode: finding.summaryCode,
      policyVersion: finding.policyVersion,
      state: 'draft',
      openedAt: finding.openedAt,
      evidence: finding.evidence
    });

    expect(() =>
      createPublicFindingCorrection({
        finding: draftFinding,
        proposerRef: 'proposer:opaque',
        policyVersion: '1.0.0',
        proposedAt: '2026-07-18T00:00:00.000Z',
        replacesEvidenceIds: [finding.evidence[0]!.id],
        replacementEvidence: [replacementEvidence]
      })
    ).toThrow('Corrections require an open public finding.');
    expect(() =>
      createPublicFindingCorrection({
        finding: { ...finding, evidenceHash: '0'.repeat(64) },
        proposerRef: 'proposer:opaque',
        policyVersion: '1.0.0',
        proposedAt: '2026-07-18T00:00:00.000Z',
        replacesEvidenceIds: [finding.evidence[0]!.id],
        replacementEvidence: [replacementEvidence]
      })
    ).toThrow('Public finding hash does not match its fields.');
  });

  it('validates correction targets against the finding evidence', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const replacementEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v2',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const input = {
      finding,
      proposerRef: 'proposer:opaque',
      policyVersion: '1.0.0',
      proposedAt: '2026-07-18T00:00:00.000Z',
      replacesEvidenceIds: [finding.evidence[0]!.id],
      replacementEvidence: [replacementEvidence]
    };

    expect(() =>
      createPublicFindingCorrection({
        ...input,
        replacesEvidenceIds: ['evidence:' + 'f'.repeat(64)]
      })
    ).toThrow('Correction targets must belong to the public finding.');
    expect(() =>
      createPublicFindingCorrection({
        ...input,
        replacesEvidenceIds: [finding.evidence[0]!.id, finding.evidence[0]!.id]
      })
    ).toThrow('Correction target evidence IDs must be unique.');
    expect(() =>
      createPublicFindingCorrection({
        ...input,
        replacementEvidence: [finding.evidence[0]!]
      })
    ).toThrow('Replacement evidence cannot retain a target evidence ID.');
  });

  it.each([
    ['statement', 'free-form statement'],
    ['url', 'https://example.test'],
    ['issuerId', 'issuer:unverified'],
    ['email', 'person@example.test'],
    ['outcome', 'resolved'],
    ['payload', { private: true }]
  ])('rejects prohibited correction field %s', (field, value) => {
    const finding = openFindingWithTwoEvidenceRecords();

    expect(() =>
      createPublicFindingCorrection({
        finding,
        proposerRef: 'proposer:opaque',
        policyVersion: '1.0.0',
        proposedAt: '2026-07-18T00:00:00.000Z',
        replacesEvidenceIds: [finding.evidence[0]!.id],
        replacementEvidence: [finding.evidence[1]!],
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects altered persisted corrections and retains no caller-owned evidence', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const replacementEvidence = {
      ...createPublicEvidence({
        category: 'public_document',
        sourceRef: 'document:terms-v2',
        digest: 'c'.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      })
    };
    const correction = createPublicFindingCorrection({
      finding,
      proposerRef: 'proposer:opaque',
      policyVersion: '1.0.0',
      proposedAt: '2026-07-18T00:00:00.000Z',
      replacesEvidenceIds: [finding.evidence[0]!.id],
      replacementEvidence: [replacementEvidence]
    });

    replacementEvidence.sourceRef = 'document:terms-v3';

    expect(correction.replacementEvidence).toMatchObject([
      { sourceRef: 'document:terms-v2' }
    ]);
    expect(() =>
      publicFindingCorrectionSchema.parse({
        ...correction,
        evidenceHash: '0'.repeat(64)
      })
    ).toThrow('Public finding correction hash does not match its fields.');
    expect(() =>
      publicFindingCorrectionSchema.parse({
        ...correction,
        proposedAt: '2026-07-18T05:30:00.000+05:30'
      })
    ).toThrow('Public evidence timestamps must be canonical UTC.');
  });
});

describe('public finding challenges', () => {
  it('creates a frozen deterministic challenge for an open finding', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const newEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-v1',
      digest: 'd'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const challenge = createPublicFindingChallenge({
      finding,
      challengerRef: 'challenger:opaque',
      reasonCode: 'conflicting_public_evidence',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-18T05:30:00.000+05:30',
      evidence: [newEvidence]
    });

    expect(challenge).toEqual(
      createPublicFindingChallenge({
        finding,
        challengerRef: 'challenger:opaque',
        reasonCode: 'conflicting_public_evidence',
        policyVersion: '1.0.0',
        challengedAt: '2026-07-18T00:00:00.000Z',
        evidence: [newEvidence]
      })
    );
    expect(challenge.findingId).toBe(finding.id);
    expect(challenge.id).toMatch(/^challenge:[a-f0-9]{64}$/);
    expect(Object.isFrozen(challenge)).toBe(true);
    expect(Object.isFrozen(challenge.evidence)).toBe(true);
    expect(publicFindingChallengeSchema.parse(challenge)).toEqual(challenge);
  });

  it('creates a material-public-evidence-omitted challenge', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const evidence = createPublicEvidence({
      category: 'signed_manifest',
      sourceRef: 'manifest:omitted-v1',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });

    expect(
      createPublicFindingChallenge({
        finding,
        challengerRef: 'challenger:opaque',
        reasonCode: 'material_public_evidence_omitted',
        policyVersion: '1.0.0',
        challengedAt: '2026-07-18T00:00:00.000Z',
        evidence: [evidence]
      }).reasonCode
    ).toBe('material_public_evidence_omitted');
  });

  it('rejects draft and tampered findings before creating a challenge', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const draftFinding = createPublicFinding({
      submitterRef: finding.submitterRef,
      type: finding.type,
      summaryCode: finding.summaryCode,
      policyVersion: finding.policyVersion,
      state: 'draft',
      openedAt: finding.openedAt,
      evidence: finding.evidence
    });
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-v1',
      digest: 'd'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const input = {
      finding,
      challengerRef: 'challenger:opaque',
      reasonCode: 'conflicting_public_evidence',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-18T00:00:00.000Z',
      evidence: [evidence]
    };

    expect(() =>
      createPublicFindingChallenge({ ...input, finding: draftFinding })
    ).toThrow('Challenges require an open public finding.');
    expect(() =>
      createPublicFindingChallenge({
        ...input,
        finding: { ...finding, evidenceHash: '0'.repeat(64) }
      })
    ).toThrow('Public finding hash does not match its fields.');
  });

  it('rejects unknown reasons and invalid challenge evidence sets', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const newEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-v1',
      digest: 'd'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });
    const input = {
      finding,
      challengerRef: 'challenger:opaque',
      reasonCode: 'conflicting_public_evidence',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-18T00:00:00.000Z',
      evidence: [newEvidence]
    };

    expect(() =>
      createPublicFindingChallenge({ ...input, reasonCode: 'unsupported' })
    ).toThrow();
    expect(() =>
      createPublicFindingChallenge({
        ...input,
        evidence: [newEvidence, newEvidence]
      })
    ).toThrow('Challenge evidence IDs must be unique.');
    expect(() =>
      createPublicFindingChallenge({ ...input, evidence: finding.evidence })
    ).toThrow('Challenges require new public evidence.');
  });

  it.each([
    ['statement', 'free-form statement'],
    ['url', 'https://example.test'],
    ['issuerId', 'issuer:unverified'],
    ['email', 'person@example.test'],
    ['bond', 'bond:unverified'],
    ['outcome', 'resolved'],
    ['payload', { private: true }]
  ])('rejects prohibited challenge field %s', (field, value) => {
    const finding = openFindingWithTwoEvidenceRecords();
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-v1',
      digest: 'd'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });

    expect(() =>
      createPublicFindingChallenge({
        finding,
        challengerRef: 'challenger:opaque',
        reasonCode: 'conflicting_public_evidence',
        policyVersion: '1.0.0',
        challengedAt: '2026-07-18T00:00:00.000Z',
        evidence: [evidence],
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects altered persisted challenges and retains no caller-owned evidence', () => {
    const finding = openFindingWithTwoEvidenceRecords();
    const callerOwnedEvidence = {
      ...createPublicEvidence({
        category: 'public_document',
        sourceRef: 'document:challenge-v1',
        digest: 'd'.repeat(64),
        publishedAt: '2026-07-18T00:00:00.000Z'
      })
    };
    const callerOwnedFinding = {
      ...finding,
      evidence: finding.evidence.map((item) => ({ ...item }))
    };
    const challenge = createPublicFindingChallenge({
      finding: callerOwnedFinding,
      challengerRef: 'challenger:opaque',
      reasonCode: 'conflicting_public_evidence',
      policyVersion: '1.0.0',
      challengedAt: '2026-07-18T00:00:00.000Z',
      evidence: [callerOwnedEvidence]
    });

    callerOwnedEvidence.sourceRef = 'document:challenge-v2';

    expect(challenge.evidence).toMatchObject([
      { sourceRef: 'document:challenge-v1' }
    ]);
    expect(() =>
      publicFindingChallengeSchema.parse({
        ...challenge,
        evidenceHash: '0'.repeat(64)
      })
    ).toThrow('Public finding challenge hash does not match its fields.');
    expect(() =>
      publicFindingChallengeSchema.parse({
        ...challenge,
        challengedAt: '2026-07-18T05:30:00.000+05:30'
      })
    ).toThrow('Public evidence timestamps must be canonical UTC.');
    expect(() =>
      publicFindingChallengeSchema.parse({
        ...challenge,
        evidence: [challenge.evidence[0]!, challenge.evidence[0]!]
      })
    ).toThrow('Challenge evidence IDs must be unique.');
  });
});

describe('public finding moderation signals', () => {
  function moderationSignalInput() {
    const finding = openFindingWithTwoEvidenceRecords();
    return {
      finding,
      reporterRef: 'reporter:opaque',
      reasonCode: 'spam_or_duplicate' as const,
      policyVersion: '1.0.0',
      signaledAt: '2026-07-18T05:30:00.000+05:30',
      targetEvidenceIds: [finding.evidence[0]!.id]
    };
  }

  it('creates a frozen deterministic signal for an open finding', () => {
    const input = moderationSignalInput();
    const signal = createPublicFindingModerationSignal(input);

    expect(signal).toEqual(
      createPublicFindingModerationSignal({
        ...input,
        signaledAt: '2026-07-18T00:00:00.000Z'
      })
    );
    expect(signal.findingId).toBe(input.finding.id);
    expect(signal.id).toMatch(/^moderation-signal:[a-f0-9]{64}$/);
    expect(Object.isFrozen(signal)).toBe(true);
    expect(Object.isFrozen(signal.targetEvidenceIds)).toBe(true);
    expect(publicFindingModerationSignalSchema.parse(signal)).toEqual(signal);
  });

  it.each([
    'spam_or_duplicate',
    'harassment_or_doxxing_risk',
    'private_data_exposure_risk',
    'manipulation_indicator'
  ] as const)('accepts bounded reason %s', (reasonCode) => {
    expect(
      createPublicFindingModerationSignal({
        ...moderationSignalInput(),
        reasonCode
      }).reasonCode
    ).toBe(reasonCode);
  });

  it('rejects draft and tampered findings before creating a signal', () => {
    const input = moderationSignalInput();
    const draftFinding = createPublicFinding({
      submitterRef: input.finding.submitterRef,
      type: input.finding.type,
      summaryCode: input.finding.summaryCode,
      policyVersion: input.finding.policyVersion,
      state: 'draft',
      openedAt: input.finding.openedAt,
      evidence: input.finding.evidence
    });

    expect(() =>
      createPublicFindingModerationSignal({ ...input, finding: draftFinding })
    ).toThrow('Moderation signals require an open public finding.');
    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        finding: { ...input.finding, evidenceHash: '0'.repeat(64) }
      })
    ).toThrow('Public finding hash does not match its fields.');
  });

  it('rejects unknown reasons and invalid target evidence IDs', () => {
    const input = moderationSignalInput();
    const foreignEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:foreign-v1',
      digest: 'f'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });

    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        reasonCode: 'unsupported'
      })
    ).toThrow();
    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        targetEvidenceIds: [
          input.finding.evidence[0]!.id,
          input.finding.evidence[0]!.id
        ]
      })
    ).toThrow('Moderation signal target evidence IDs must be unique.');
    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        targetEvidenceIds: [foreignEvidence.id]
      })
    ).toThrow('Moderation signal targets must belong to the public finding.');
    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        targetEvidenceIds: []
      })
    ).toThrow();
    expect(() =>
      createPublicFindingModerationSignal({
        ...input,
        targetEvidenceIds: Array.from(
          { length: 21 },
          (_, index) => `evidence:${index.toString(16).padStart(64, '0')}`
        )
      })
    ).toThrow();
  });

  it.each([
    ['statement', 'free-form report'],
    ['url', 'https://example.test'],
    ['issuerId', 'issuer:unverified'],
    ['email', 'person@example.test'],
    ['severity', 'critical'],
    ['outcome', 'removed'],
    ['actorRef', 'actor:unverified'],
    ['moderatorRef', 'moderator:unverified'],
    ['enforcement', 'suspend'],
    ['payload', { private: true }]
  ])('rejects prohibited moderation signal field %s', (field, value) => {
    expect(() =>
      createPublicFindingModerationSignal({
        ...moderationSignalInput(),
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects altered persisted signals and detaches caller-owned targets', () => {
    const input = moderationSignalInput();
    const callerTargets = [...input.targetEvidenceIds];
    const signal = createPublicFindingModerationSignal({
      ...input,
      targetEvidenceIds: callerTargets,
      signaledAt: '2026-07-18T00:00:00.000Z'
    });

    callerTargets[0] = input.finding.evidence[1]!.id;

    expect(signal.targetEvidenceIds).toEqual([input.finding.evidence[0]!.id]);
    expect(() =>
      publicFindingModerationSignalSchema.parse({
        ...signal,
        signalHash: '0'.repeat(64)
      })
    ).toThrow(
      'Public finding moderation signal hash does not match its fields.'
    );
    expect(() =>
      publicFindingModerationSignalSchema.parse({
        ...signal,
        signaledAt: '2026-07-18T05:30:00.000+05:30'
      })
    ).toThrow('Public evidence timestamps must be canonical UTC.');
    expect(() =>
      publicFindingModerationSignalSchema.parse({
        ...signal,
        targetEvidenceIds: [
          signal.targetEvidenceIds[0]!,
          signal.targetEvidenceIds[0]!
        ]
      })
    ).toThrow('Moderation signal target evidence IDs must be unique.');
    expect(() =>
      publicFindingModerationSignalSchema.parse({
        ...signal,
        id: `moderation-signal:${'0'.repeat(64)}`
      })
    ).toThrow('Public finding moderation signal ID is invalid.');
  });
});
