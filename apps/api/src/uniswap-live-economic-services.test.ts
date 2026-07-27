import {
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas
} from '@project-dino/contracts';
import {
  approvedStockTokenUniswapMarkets,
  type RobinhoodStockTokenListPort
} from '@project-dino/observation';
import { describe, expect, it } from 'vitest';
import { createUniswapLiveEconomicServices } from './uniswap-live-economic-services.js';
import type { UniswapLiveChainReader } from './uniswap-live-rpc.js';

const blockHash = `0x${'d'.repeat(64)}` as const;
const invalidCodeHash: `0x${string}` = `0x${'0'.repeat(64)}`;
const browserSessionRef = `0x${'7'.repeat(64)}`;
const wallet = `0x${'8'.repeat(40)}`;

describe('multi-market Uniswap live economic services', () => {
  it('fails closed while the official feed reports a pending corporate-action multiplier', async () => {
    const market = approvedStockTokenUniswapMarkets.find(
      ({ symbol }) => symbol === 'AAPL'
    );
    if (market === undefined) throw new Error('AAPL fixture is missing.');
    const services = createUniswapLiveEconomicServices({
      markets: [market],
      robinhood: {
        list: () =>
          Promise.resolve([
            {
              assetId: market.assetId,
              contractAddress: market.config.stockToken,
              name: market.symbol,
              symbol: market.symbol,
              currentMultiplier: '1.000000000000000000',
              pendingMultiplier: '0.500000000000000000',
              logoUrl: 'https://cdn.example.test/aapl.png',
              status: 'active',
              tradingCapabilities: null
            }
          ])
      },
      quotes: { quote: () => Promise.reject(new Error('not used')) },
      chain: {
        referenceBlock: () =>
          Promise.resolve({ number: '100', hash: blockHash }),
        block: () => Promise.resolve({ number: '100', hash: blockHash }),
        codeHash: () => Promise.resolve(market.config.stockTokenCodeHash),
        decimals: () => Promise.resolve(18),
        balance: () => Promise.resolve('0'),
        allowance: () => Promise.resolve('0'),
        receipt: () => Promise.resolve(null)
      },
      releaseEnabled: true,
      finalityConfirmations: 12
    });

    await expect(
      services.directory.list({ limit: 100, states: ['verified'] })
    ).rejects.toThrow(
      'No approved Stock Token market passed current validation.'
    );
  });

  it('preserves preflight release evidence for an advancing-clock approval plan', async () => {
    const markets = approvedStockTokenUniswapMarkets.filter(({ symbol }) =>
      ['AAPL', 'NVDA'].includes(symbol)
    );
    const nvda = markets.find(({ symbol }) => symbol === 'NVDA');
    const aapl = markets.find(({ symbol }) => symbol === 'AAPL');
    if (nvda === undefined) throw new Error('NVDA fixture is missing.');
    if (aapl === undefined) throw new Error('AAPL fixture is missing.');
    let mismatchedContract: string | null = null;
    const robinhood: RobinhoodStockTokenListPort = {
      list: () =>
        Promise.resolve(
          markets.map((market) => ({
            assetId: market.assetId,
            contractAddress: market.config.stockToken,
            name: market.symbol,
            symbol: market.symbol,
            currentMultiplier: '1.000000000000000000',
            pendingMultiplier: null,
            logoUrl: `https://cdn.example.test/${market.symbol}.png`,
            status: 'active' as const,
            tradingCapabilities: null
          }))
        )
    };
    const chain: UniswapLiveChainReader = {
      referenceBlock: () => Promise.resolve({ number: '100', hash: blockHash }),
      block: () => Promise.resolve({ number: '100', hash: blockHash }),
      codeHash(address) {
        if (address.toLowerCase() === mismatchedContract?.toLowerCase()) {
          return Promise.resolve(invalidCodeHash);
        }
        const market = markets.find(
          ({ config }) =>
            config.stockToken.toLowerCase() === address.toLowerCase()
        );
        if (market !== undefined) {
          return Promise.resolve(market.config.stockTokenCodeHash);
        }
        throw new Error('Unexpected contract.');
      },
      decimals: () => Promise.resolve(18),
      balance: () => Promise.resolve('10000000000'),
      allowance: () => Promise.resolve('0'),
      receipt: () => Promise.resolve(null)
    };
    let currentTime = new Date('2026-07-22T18:00:00.000Z');
    const services = createUniswapLiveEconomicServices({
      markets,
      robinhood,
      quotes: { quote: () => Promise.reject(new Error('not used')) },
      chain,
      releaseEnabled: true,
      finalityConfirmations: 12,
      clock: () => new Date(currentTime)
    });

    const initialDirectory = await services.directory.list({
      limit: 100,
      states: ['verified']
    });
    expect(initialDirectory.items.map(({ symbol }) => symbol).sort()).toEqual([
      'AAPL',
      'NVDA'
    ]);

    mismatchedContract = aapl.config.stockToken;
    const filteredDirectory = await services.directory.list({
      limit: 100,
      states: ['verified']
    });
    expect(filteredDirectory.items.map(({ symbol }) => symbol)).toEqual([
      'NVDA'
    ]);

    const schemas = createTrackBRouterSchemas('mainnet', nvda.policy);
    const request = schemas.eligibilityInitiationRequestSchema.parse({
      wallet,
      chainId: 4663,
      action: 'swap',
      assetId: nvda.policy.assetId,
      assetContract: nvda.policy.assetContract,
      tokenIn: nvda.policy.tokenIn,
      tokenOut: nvda.policy.tokenOut,
      exactInput: '1000000',
      returnPath: '/dashboard/disputes',
      policyId: nvda.policy.policyId,
      policyVersion: nvda.policy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const initiation = await services.eligibility.initiate(request, {
      browserSessionRef,
      csrfVerified: true
    });
    expect(initiation.providerId).toBe(
      'provider:dino:public-market-availability'
    );

    const quoteRequest = schemas.quoteRequestSchema.parse({
      eligibilityId: initiation.handoffId,
      wallet,
      chainId: 4663,
      action: 'swap',
      assetId: nvda.policy.assetId,
      assetContract: nvda.policy.assetContract,
      tokenIn: nvda.policy.tokenIn,
      tokenOut: nvda.policy.tokenOut,
      exactInput: '1000000',
      slippageBps: 50,
      requestedAt: currentTime.toISOString(),
      deadline: '2026-07-22T18:10:00.000Z',
      policyId: nvda.policy.policyId,
      policyVersion: nvda.policy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const requestFingerprint = schemas.hashQuoteRequest(quoteRequest);
    const quoteResult = schemas
      .quoteResultForRequestSchema(quoteRequest)
      .parse({
        requestFingerprint,
        slippageBps: quoteRequest.slippageBps,
        comparisonReferenceBlock: '100',
        comparisonObservedAt: '2026-07-22T18:00:00.000Z',
        comparisonExpiresAt: '2026-07-22T18:00:30.000Z',
        quotes: [
          {
            status: 'available',
            venueId: nvda.config.venueId,
            requestFingerprint,
            quoteId: 'quote:uniswap:nvda',
            adapterId: nvda.config.adapterId,
            router: nvda.config.router,
            spender: nvda.policy.approvedVenues[0].spender,
            chainId: 4663,
            tokenIn: nvda.policy.tokenIn,
            tokenOut: nvda.policy.tokenOut,
            exactInput: quoteRequest.exactInput,
            expectedOutput: '5000000000000000',
            minimumOutput: '4975000000000000',
            venueFee: {
              assetContract: nvda.policy.tokenIn,
              amount: '10000'
            },
            amountBasis: 'net_output_after_venue_fee',
            referenceBlock: '100',
            observedAt: '2026-07-22T18:00:00.000Z',
            expiresAt: '2026-07-22T18:00:30.000Z',
            schemaVersion: '1.0.0'
          }
        ],
        policyId: nvda.policy.policyId,
        policyVersion: nvda.policy.policyVersion,
        schemaVersion: '1.0.0'
      });
    const selection = schemas
      .quoteSelectionForResultSchema(quoteRequest, quoteResult)
      .parse({
        selectionId: `0x${'9'.repeat(64)}`,
        requestFingerprint,
        venueId: nvda.config.venueId,
        quoteId: 'quote:uniswap:nvda',
        selectedAt: '2026-07-22T18:00:00.000Z',
        policyId: nvda.policy.policyId,
        policyVersion: nvda.policy.policyVersion,
        schemaVersion: '1.0.0'
      });
    const actionSchemas = createTrackBActionPreflightSchemas(
      'mainnet',
      nvda.policy
    );
    const preflightRequest = actionSchemas.requestSchema.parse({
      actionId: `0x${'a'.repeat(64)}`,
      wallet,
      chainId: 4663,
      action: 'swap',
      assetId: nvda.policy.assetId,
      tokenIn: nvda.policy.tokenIn,
      exactInput: quoteRequest.exactInput,
      requestFingerprint,
      selectionId: selection.selectionId,
      venueId: selection.venueId,
      quoteId: selection.quoteId,
      slippageBps: quoteRequest.slippageBps,
      minimumOutput: '4975000000000000',
      deadline: quoteRequest.deadline,
      referenceBlockNumber: '100',
      referenceBlockHash: blockHash,
      policyId: nvda.policy.policyId,
      policyVersion: nvda.policy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const preflight = await services.preflight.preflight(preflightRequest);

    currentTime = new Date('2026-07-22T18:00:03.000Z');
    const allowance = await services.allowance.observe({
      wallet,
      chainId: 4663,
      token: nvda.policy.tokenIn,
      spender: nvda.policy.approvedVenues[0].spender
    });
    const plan = await services.plans.prepare({
      request: quoteRequest,
      result: quoteResult,
      selection,
      preflight,
      allowance
    });

    expect(schemas.allowanceObservationSchema.parse(allowance)).toEqual(
      allowance
    );
    expect(plan.steps.map(({ kind }) => kind)).toEqual([
      'approve_exact',
      'swap'
    ]);
  });
});
