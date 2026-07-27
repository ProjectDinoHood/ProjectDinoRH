import {
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  localSyntheticTrackBPolicy
} from '@project-dino/contracts';
import { describe, expect, it } from 'vitest';
import { createLocalSyntheticEconomicServices } from './local-synthetic-economic-services.js';

const wallet = '0x0000000000000000000000000000000000000007';
const clock = () => new Date('2026-07-21T12:00:00.000Z');

describe('local synthetic economic services', () => {
  it('produces one complete non-custodial Track B plan', async () => {
    const services = createLocalSyntheticEconomicServices({ clock });
    const schemas = createTrackBRouterSchemas(
      'testnet',
      localSyntheticTrackBPolicy
    );
    const preflightSchemas = createTrackBActionPreflightSchemas(
      'testnet',
      localSyntheticTrackBPolicy
    );
    const directory = await services.directory.list({
      limit: 24,
      states: ['verified']
    });
    expect(directory.items).toHaveLength(1);
    expect(directory.items[0]).toMatchObject({
      assetId: localSyntheticTrackBPolicy.assetId,
      economicallyEligible: false,
      state: 'verified'
    });

    const initiation = schemas.eligibilityInitiationRequestSchema.parse({
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: localSyntheticTrackBPolicy.assetId,
      assetContract: localSyntheticTrackBPolicy.assetContract,
      tokenIn: localSyntheticTrackBPolicy.tokenIn,
      tokenOut: localSyntheticTrackBPolicy.tokenOut,
      exactInput: '1000',
      returnPath: '/dashboard/disputes',
      policyId: localSyntheticTrackBPolicy.policyId,
      policyVersion: localSyntheticTrackBPolicy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const session = {
      browserSessionRef: `0x${'a'.repeat(64)}`,
      csrfVerified: true as const
    };
    const handoff = await services.eligibility.initiate(initiation, session);
    const eligibility = await services.eligibility.status(
      handoff.handoffId,
      session
    );
    expect(eligibility).toMatchObject({ status: 'eligible', wallet });
    if (eligibility.status !== 'eligible')
      throw new Error('Expected eligible.');

    const quoteRequest = schemas.quoteRequestSchema.parse({
      eligibilityId: eligibility.eligibilityId,
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: localSyntheticTrackBPolicy.assetId,
      assetContract: localSyntheticTrackBPolicy.assetContract,
      tokenIn: localSyntheticTrackBPolicy.tokenIn,
      tokenOut: localSyntheticTrackBPolicy.tokenOut,
      exactInput: '1000',
      slippageBps: 100,
      requestedAt: clock().toISOString(),
      deadline: '2026-07-21T12:10:00.000Z',
      policyId: localSyntheticTrackBPolicy.policyId,
      policyVersion: localSyntheticTrackBPolicy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const quotes = await services.quotes.quote(quoteRequest);
    expect(quotes.quotes).toHaveLength(1);
    expect(quotes.quotes.every((quote) => quote.status === 'available')).toBe(
      true
    );
    const selectedQuote = quotes.quotes[0];
    if (selectedQuote?.status !== 'available') {
      throw new Error('Expected available quote.');
    }
    const selection = schemas
      .quoteSelectionForResultSchema(quoteRequest, quotes)
      .parse({
        selectionId: `0x${'b'.repeat(64)}`,
        requestFingerprint: quotes.requestFingerprint,
        venueId: selectedQuote.venueId,
        quoteId: selectedQuote.quoteId,
        selectedAt: clock().toISOString(),
        policyId: localSyntheticTrackBPolicy.policyId,
        policyVersion: localSyntheticTrackBPolicy.policyVersion,
        schemaVersion: '1.0.0'
      });
    const preflightRequest = preflightSchemas.requestSchema.parse({
      actionId: `0x${'c'.repeat(64)}`,
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: localSyntheticTrackBPolicy.assetId,
      tokenIn: localSyntheticTrackBPolicy.tokenIn,
      exactInput: '1000',
      requestFingerprint: quotes.requestFingerprint,
      selectionId: selection.selectionId,
      venueId: selection.venueId,
      quoteId: selection.quoteId,
      slippageBps: quoteRequest.slippageBps,
      minimumOutput: selectedQuote.minimumOutput,
      deadline: quoteRequest.deadline,
      referenceBlockNumber: quotes.comparisonReferenceBlock,
      referenceBlockHash: `0x${'d'.repeat(64)}`,
      policyId: localSyntheticTrackBPolicy.policyId,
      policyVersion: localSyntheticTrackBPolicy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const preflight = await services.preflight.preflight(preflightRequest);
    expect(preflight.status).toBe('available');
    const allowance = await services.allowance.observe({
      wallet,
      chainId: 46630,
      token: localSyntheticTrackBPolicy.tokenIn,
      spender: selectedQuote.spender
    });
    const plan = await services.plans.prepare({
      request: quoteRequest,
      result: quotes,
      selection,
      allowance,
      preflight
    });

    expect(plan.steps).toHaveLength(2);
    expect(plan.steps[0]).toMatchObject({
      kind: 'approve_exact',
      from: wallet,
      to: localSyntheticTrackBPolicy.tokenIn,
      value: '0x0',
      spender: selectedQuote.spender,
      amount: quoteRequest.exactInput
    });
    expect(plan.steps[1]).toMatchObject({
      kind: 'swap',
      from: wallet,
      to: selectedQuote.router,
      value: '0x0',
      recipient: wallet,
      refundRecipient: wallet
    });
    expect(plan).not.toHaveProperty('signature');
    expect(plan).not.toHaveProperty('feeCollector');
  });
});
