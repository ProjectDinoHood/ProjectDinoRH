import { describe, expect, it } from 'vitest';
import {
  assetHistoryResponseSchema,
  assetsResponseSchema,
  assetSummarySchema,
  createEconomicAssetQualifier,
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingChallenge,
  createPublicFindingCorrection,
  createPublicFindingModerationSignal,
  createPublicFindingResponse,
  createPublicVerificationTimeline,
  createPublicVerificationTimelineEntry,
  createGateBIssuanceState,
  documentsResponseSchema,
  economicAssetQualificationCategories,
  gateBIssuanceStateSchema,
  hashRetailEconomicAuthorization,
  materialFactSchema,
  publicDocumentSchema,
  publicVerificationTimelineSchema,
  sourceLabelSchema,
  transitionGateBIssuance,
  walletAddressSchema
} from './index.js';

describe('public contracts', () => {
  it('exposes the merged retail economic authorization contract', () => {
    const input = {
      environment: 'testnet',
      verifyingContract: '0x1000000000000000000000000000000000000001',
      authorization: {
        authorizationId:
          '0x0101010101010101010101010101010101010101010101010101010101010101',
        wallet: '0x2000000000000000000000000000000000000001',
        chainId: 46630,
        policyId: 'retail-policy-1',
        providerId: 'provider-1',
        action: 'wrap',
        assetId: 'asset-1',
        assetContract: '0x3000000000000000000000000000000000000001',
        targetContract: '0x4000000000000000000000000000000000000001',
        maximumAmount: '1000',
        nonce: '7',
        issuedAt: '2026-07-20T09:00:00.000Z',
        validFrom: '2026-07-20T09:01:00.000Z',
        expiresAt: '2026-07-20T09:06:00.000Z',
        schemaVersion: '1.0.0'
      }
    } as const;

    const first = hashRetailEconomicAuthorization(input);
    const second = hashRetailEconomicAuthorization(input);

    expect(first).toMatch(/^0x[a-f0-9]{64}$/);
    expect(second).toBe(first);
  });

  it('exposes the merged economic asset qualifier', () => {
    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      {
        qualificationId:
          '0x0101010101010101010101010101010101010101010101010101010101010101',
        environment: 'testnet',
        chainId: 46630,
        assetId: 'asset:synthetic:testnet',
        sourceToken: '0x1000000000000000000000000000000000000001',
        wrapperVault: '0x1000000000000000000000000000000000000002',
        wrappedToken: '0x1000000000000000000000000000000000000003',
        usdG: '0x1000000000000000000000000000000000000004',
        wrapperDecimals: 18,
        schemaVersion: '1.0.0'
      },
      new Date('2026-07-20T11:00:00.000Z')
    );

    expect(economicAssetQualificationCategories).toHaveLength(12);
    expect(result).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incomplete',
        missing: economicAssetQualificationCategories
      }
    });
  });

  it('exposes public verification contracts', () => {
    const finding = createPublicFinding({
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
      ]
    });

    expect(finding.id).toMatch(/^finding:/);
  });

  it('exposes public verification timeline contracts', () => {
    const finding = createPublicFinding({
      submitterRef: 'submitter:pseudonymous',
      type: 'source_conflict',
      summaryCode: 'conflicting_public_source',
      policyVersion: '1.0.0',
      state: 'open',
      openedAt: '2026-07-18T00:00:00.000Z',
      evidence: [
        createPublicEvidence({
          category: 'public_document',
          sourceRef: 'document:timeline-v1',
          digest: 'e'.repeat(64),
          publishedAt: '2026-07-18T00:00:00.000Z'
        })
      ]
    });

    const entry = createPublicVerificationTimelineEntry({
      finding,
      record: finding
    });
    const timeline = createPublicVerificationTimeline({
      findingId: finding.id,
      entries: [entry]
    });

    expect(entry.id).toMatch(/^timeline-entry:/);
    expect(publicVerificationTimelineSchema.parse(timeline)).toEqual(timeline);
  });

  it('exposes public finding response contracts', () => {
    const finding = createPublicFinding({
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

    expect(
      createPublicFindingResponse({
        finding,
        responderRef: 'responder:opaque',
        kind: 'acknowledgement',
        policyVersion: '1.0.0',
        respondedAt: '2026-07-18T00:00:00.000Z',
        evidence: finding.evidence
      }).id
    ).toMatch(/^response:/);
  });

  it('exposes public finding correction contracts', () => {
    const finding = createPublicFinding({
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
    const replacementEvidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:terms-v2',
      digest: 'b'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });

    expect(
      createPublicFindingCorrection({
        finding,
        proposerRef: 'proposer:opaque',
        policyVersion: '1.0.0',
        proposedAt: '2026-07-18T00:00:00.000Z',
        replacesEvidenceIds: [finding.evidence[0]!.id],
        replacementEvidence: [replacementEvidence]
      }).id
    ).toMatch(/^correction:/);
  });

  it('exposes public finding challenge contracts', () => {
    const finding = createPublicFinding({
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
    const evidence = createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:challenge-v1',
      digest: 'b'.repeat(64),
      publishedAt: '2026-07-18T00:00:00.000Z'
    });

    expect(
      createPublicFindingChallenge({
        finding,
        challengerRef: 'challenger:opaque',
        reasonCode: 'conflicting_public_evidence',
        policyVersion: '1.0.0',
        challengedAt: '2026-07-18T00:00:00.000Z',
        evidence: [evidence]
      }).id
    ).toMatch(/^challenge:/);
  });

  it('exposes public finding moderation signal contracts', () => {
    const finding = createPublicFinding({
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

    expect(
      createPublicFindingModerationSignal({
        finding,
        reporterRef: 'reporter:opaque',
        reasonCode: 'manipulation_indicator',
        policyVersion: '1.0.0',
        signaledAt: '2026-07-18T00:00:00.000Z',
        targetEvidenceIds: [finding.evidence[0]!.id]
      }).id
    ).toMatch(/^moderation-signal:/);
  });

  it('exposes durable Gate B issuance contracts', () => {
    const initial = gateBIssuanceStateSchema.parse(
      JSON.parse(JSON.stringify(createGateBIssuanceState()))
    );
    const transition = transitionGateBIssuance(initial, {
      kind: 'approve_template',
      template: {
        templateId: 'template:public-boundary',
        templateVersion: '1.0.0',
        contentHash: 'a'.repeat(64),
        approvalReferenceIds: ['approval:public-boundary'],
        approvedAt: '2026-07-15T00:00:00.000Z',
        use: 'local_synthetic_simulation'
      }
    });

    expect(transition.ok).toBe(true);
  });

  it('requires a source for every material fact', () => {
    expect(() =>
      materialFactSchema.parse({
        category: 'supply',
        label: 'Supply',
        value: '1000',
        observedAt: null,
        reference: null
      })
    ).toThrow();
  });

  it('requires a known category for every material fact', () => {
    const fact = {
      label: 'Supply',
      value: '1000',
      source: 'observed_onchain',
      observedAt: null,
      reference: null
    };

    expect(() => materialFactSchema.parse(fact)).toThrow();
    expect(() =>
      materialFactSchema.parse({ ...fact, category: 'compliance' })
    ).toThrow();
    expect(materialFactSchema.parse({ ...fact, category: 'supply' })).toEqual({
      ...fact,
      category: 'supply'
    });
  });

  it('keeps open and resolved findings distinct', () => {
    expect(sourceLabelSchema.parse('open_finding')).toBe('open_finding');
    expect(sourceLabelSchema.parse('resolved_finding')).toBe(
      'resolved_finding'
    );
  });

  it('rejects invalid chain identifiers', () => {
    expect(() =>
      assetSummarySchema.parse({
        id: 'test',
        name: 'Test',
        symbol: 'TST',
        chainId: 0,
        contractAddress: '0x0000000000000000000000000000000000000001',
        status: 'observed',
        facts: []
      })
    ).toThrow();
  });

  it('bounds public asset material facts', () => {
    const facts = Array.from({ length: 501 }, (_, index) => ({
      category: 'other' as const,
      label: `Fact ${String(index)}`,
      value: `fact-${String(index)}`,
      source: 'observed_onchain' as const,
      observedAt: null,
      reference: null
    }));
    const asset = {
      id: 'test',
      name: 'Test',
      symbol: 'TST',
      chainId: 31337,
      contractAddress: '0x0000000000000000000000000000000000000001',
      status: 'observed' as const,
      facts: facts.slice(0, 500)
    };

    expect(assetSummarySchema.parse(asset).facts).toHaveLength(500);
    expect(() => assetSummarySchema.parse({ ...asset, facts })).toThrow();
  });

  it('rejects false catalog qualification claims', () => {
    const observedAsset = {
      id: 'test',
      name: 'Test',
      symbol: 'TST',
      chainId: 31337,
      contractAddress: '0x0000000000000000000000000000000000000001',
      status: 'observed' as const,
      facts: []
    };
    const response = {
      data: [observedAsset],
      asOf: '2026-07-18T00:00:00.000Z',
      qualified: true
    };

    expect(() =>
      assetsResponseSchema.parse({ ...response, data: [] })
    ).toThrow();
    expect(() =>
      assetsResponseSchema.parse({
        ...response,
        data: [{ ...observedAsset, status: 'stale' }]
      })
    ).toThrow();
    expect(assetsResponseSchema.parse(response)).toEqual(response);
    expect(
      assetsResponseSchema.parse({
        ...response,
        data: [{ ...observedAsset, status: 'disputed' }],
        qualified: false
      })
    ).toMatchObject({ qualified: false });
  });

  it('bounds public asset catalog responses', () => {
    const data = Array.from({ length: 101 }, (_, index) => ({
      id: `asset-${String(index)}`,
      name: `Asset ${String(index)}`,
      symbol: `A${String(index)}`,
      chainId: 31337,
      contractAddress: `0x${index.toString(16).padStart(40, '0')}`,
      status: 'observed' as const,
      facts: []
    }));
    const response = {
      data: data.slice(0, 100),
      asOf: '2026-07-19T00:00:00.000Z',
      qualified: false
    };

    expect(assetsResponseSchema.parse(response).data).toHaveLength(100);
    expect(() => assetsResponseSchema.parse({ ...response, data })).toThrow();
  });

  it('requires unique public catalog asset IDs', () => {
    const first = {
      id: 'asset-a',
      name: 'Shared name',
      symbol: 'SAME',
      chainId: 31337,
      contractAddress: '0x0000000000000000000000000000000000000001',
      status: 'observed' as const,
      facts: []
    };
    const second = {
      ...first,
      id: 'asset-b',
      contractAddress: '0x0000000000000000000000000000000000000002'
    };
    const response = {
      data: [first, second],
      asOf: '2026-07-19T00:00:00.000Z',
      qualified: false
    };

    expect(assetsResponseSchema.parse(response)).toEqual(response);
    expect(() =>
      assetsResponseSchema.parse({
        ...response,
        data: [first, { ...second, id: first.id }]
      })
    ).toThrow();
  });

  it('requires unique public catalog network identities', () => {
    const first = {
      id: 'asset-a',
      name: 'Asset A',
      symbol: 'AAA',
      chainId: 31337,
      contractAddress: '0x00000000000000000000000000000000000000ab',
      status: 'observed' as const,
      facts: []
    };
    const second = {
      ...first,
      id: 'asset-b',
      name: 'Asset B',
      symbol: 'BBB',
      chainId: 31338,
      contractAddress: '0x00000000000000000000000000000000000000AB'
    };
    const response = {
      data: [first, second],
      asOf: '2026-07-19T00:00:00.000Z',
      qualified: false
    };

    expect(assetsResponseSchema.parse(response)).toEqual(response);
    expect(() =>
      assetsResponseSchema.parse({
        ...response,
        data: [first, { ...second, chainId: first.chainId }]
      })
    ).toThrow();
  });

  it('accepts only complete EVM addresses', () => {
    expect(() => walletAddressSchema.parse('0x1234')).toThrow();
    expect(
      walletAddressSchema.parse('0x0000000000000000000000000000000000000001')
    ).toHaveLength(42);
  });

  it('requires publication rights evidence for public documents', () => {
    expect(() =>
      publicDocumentSchema.parse({
        id: 'offering-memo',
        assetId: 'sample',
        title: 'Offering memorandum',
        version: '1',
        url: 'https://issuer.example/documents/offering.pdf',
        sha256: 'a'.repeat(64),
        publishedAt: '2026-07-13T00:00:00.000Z',
        source: 'declared_by_issuer',
        publisher: 'Synthetic issuer'
      })
    ).toThrow();
  });

  it('bounds and allowlists public document responses', () => {
    const document = {
      id: 'sample',
      assetId: 'sample',
      title: 'Synthetic document',
      version: '1',
      url: 'https://issuer.example/sample.pdf',
      sha256: 'a'.repeat(64),
      publishedAt: '2026-07-13T00:00:00.000Z',
      source: 'declared_by_issuer' as const,
      publisher: 'Synthetic issuer',
      rightsEvidenceId: 'rights-1'
    };
    const response = {
      data: Array.from({ length: 101 }, (_, index) => ({
        ...document,
        id: `sample-${index}`
      })),
      asOf: '2026-07-13T00:01:00.000Z'
    };

    expect(() => documentsResponseSchema.parse(response)).toThrow();
    expect(() =>
      documentsResponseSchema.parse({
        ...response,
        data: [document],
        internalCursor: 'private'
      })
    ).toThrow();
  });

  it('requires unique public document IDs', () => {
    const first = {
      id: 'document-a',
      assetId: 'sample',
      title: 'Shared title',
      version: '1',
      url: 'https://issuer.example/document-a.pdf',
      sha256: 'a'.repeat(64),
      publishedAt: '2026-07-13T00:00:00.000Z',
      source: 'declared_by_issuer' as const,
      publisher: 'Synthetic issuer',
      rightsEvidenceId: 'rights-1'
    };
    const second = {
      ...first,
      id: 'document-b',
      url: 'https://issuer.example/document-b.pdf',
      sha256: 'b'.repeat(64),
      rightsEvidenceId: 'rights-2'
    };
    const response = {
      data: [first, second],
      asOf: '2026-07-13T00:01:00.000Z'
    };

    expect(documentsResponseSchema.parse(response)).toEqual(response);
    expect(() =>
      documentsResponseSchema.parse({
        ...response,
        data: [first, { ...second, id: first.id }]
      })
    ).toThrow();
  });

  it('requires unique finalized history event IDs', () => {
    const first = {
      id: 'event-a',
      assetId: 'sample',
      transactionHash: `0x${'a'.repeat(64)}`,
      blockNumber: '100',
      logIndex: 0,
      eventName: 'Transfer',
      finality: 'final' as const,
      observedAt: '2026-07-13T00:00:00.000Z',
      finalizedAt: '2026-07-13T00:01:00.000Z',
      source: 'observed_onchain' as const
    };
    const second = {
      ...first,
      id: 'event-b',
      logIndex: 1
    };
    const response = {
      data: [first, second],
      asOf: '2026-07-13T00:02:00.000Z'
    };

    expect(assetHistoryResponseSchema.parse(response)).toEqual(response);
    expect(() =>
      assetHistoryResponseSchema.parse({
        ...response,
        data: [first, { ...second, id: first.id }]
      })
    ).toThrow();
  });

  it('rejects synthetic identity fields from public observation results', () => {
    expect(() =>
      publicDocumentSchema.parse({
        id: 'sample',
        assetId: 'sample',
        title: 'Synthetic document',
        version: '1',
        url: 'https://issuer.example/sample.pdf',
        sha256: 'a'.repeat(64),
        publishedAt: '2026-07-13T00:00:00.000Z',
        source: 'declared_by_issuer',
        publisher: 'Synthetic issuer',
        rightsEvidenceId: 'rights-1',
        passportNumber: 'SYNTHETIC-123'
      })
    ).toThrow();
  });
});
