import {
  buildTrackBVenueQuoteComparison,
  createLocalSyntheticTrackBDexCalldataCodec,
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  deriveTrackBMinimumOutput,
  localSyntheticTrackBPolicy,
  prepareTrackBSwapTransactionPlan,
  type TrackBActionPreflightResult,
  type TrackBEligibilityInitiationRequest,
  type TrackBRouterServices
} from '@project-dino/contracts';
import { createHash } from 'node:crypto';

type LocalSyntheticOptions = Readonly<{ clock?: () => Date }>;

const blockNumber = '100';
const blockHash = `0x${'d'.repeat(64)}` as const;
const codeHash = `0x${'e'.repeat(64)}` as const;
const releaseId = 'release:local-synthetic-track-b:1';
const providerId = 'provider:local-synthetic:eligibility';
const localAdapterBoundary = Promise.resolve();

function hashIdentifier(value: string) {
  return `0x${createHash('sha256').update(value).digest('hex')}` as const;
}

function addSeconds(instant: Date, seconds: number) {
  return new Date(instant.getTime() + seconds * 1000).toISOString();
}

function minimumInstant(...values: string[]) {
  return new Date(Math.min(...values.map(Date.parse))).toISOString();
}

export function createLocalSyntheticEconomicServices(
  options: LocalSyntheticOptions = {}
): TrackBRouterServices {
  const clock = options.clock ?? (() => new Date());
  const schemas = createTrackBRouterSchemas(
    'testnet',
    localSyntheticTrackBPolicy
  );
  const preflightSchemas = createTrackBActionPreflightSchemas(
    'testnet',
    localSyntheticTrackBPolicy
  );
  const eligibilityRecords = new Map<
    string,
    Readonly<{
      request: TrackBEligibilityInitiationRequest;
      browserSessionRef: string;
      cancelled: boolean;
      verifiedAt: string;
      expiresAt: string;
    }>
  >();
  const plans = new Map<
    string,
    Readonly<{ observedAt: string; cancelled: boolean }>
  >();
  const preflightRecords = new Map<string, TrackBActionPreflightResult>();

  const now = () => {
    const value = clock();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new Error('Local synthetic clock is invalid.');
    }
    return value;
  };
  const releaseObservedAt = new Date(now().getTime() - 1000);
  const releaseObservation = () => {
    return {
      releaseId,
      track: 'track_b' as const,
      environment: 'testnet' as const,
      chainId: 46630 as const,
      policyId: localSyntheticTrackBPolicy.policyId,
      policyVersion: localSyntheticTrackBPolicy.policyVersion,
      state: {
        state: 'entry_and_exit' as const,
        newEntryAllowed: true as const,
        exitEntitlementsRemainValid: false as const,
        requiredDependencies: [
          'action_preflight',
          'allowance_observer',
          'dex_calldata_codec',
          'directory',
          'eligibility_provider',
          'receipt_observer',
          'rpc',
          'uniswap_v3_quote'
        ]
      },
      observedAt: releaseObservedAt.toISOString(),
      expiresAt: addSeconds(releaseObservedAt, 86_400),
      schemaVersion: '1.0.0' as const
    };
  };
  const directoryAsset = () => {
    const observedAt = now();
    return {
      observationId: `directory-observation:${localSyntheticTrackBPolicy.assetId}:${blockNumber}`,
      environment: 'testnet' as const,
      chainId: 46630 as const,
      registryId: 'registry:local-synthetic:1',
      registryEntryId: 'registry-entry:local-synthetic-stock:1',
      assetId: localSyntheticTrackBPolicy.assetId,
      contractAddress: localSyntheticTrackBPolicy.assetContract,
      codeHash,
      name: 'Synthetic Robinhood Stock Token',
      symbol: 'RHSYN',
      decimals: 18,
      state: 'verified' as const,
      reason: 'exact_provider_agreement' as const,
      sourceIds: [
        'provider:local-synthetic:registry-a',
        'provider:local-synthetic:registry-b'
      ] as [string, string],
      referenceBlock: blockNumber,
      referenceHash: blockHash,
      observedAt: observedAt.toISOString(),
      expiresAt: addSeconds(observedAt, 300),
      economicallyEligible: false as const,
      schemaVersion: '1.0.0' as const
    };
  };

  const services: TrackBRouterServices = {
    directory: {
      async list(request) {
        await localAdapterBoundary;
        const asset = directoryAsset();
        const query = request.query?.toLowerCase();
        const matchesQuery =
          query === undefined ||
          asset.name.toLowerCase().includes(query) ||
          asset.symbol.toLowerCase().includes(query) ||
          asset.assetId.toLowerCase().includes(query);
        const matchesState =
          request.states === undefined || request.states.includes(asset.state);
        const afterCursor =
          request.afterAssetId === undefined ||
          asset.assetId > request.afterAssetId;
        return {
          items: matchesQuery && matchesState && afterCursor ? [asset] : [],
          asOf: now().toISOString()
        };
      },
      async detail(assetId) {
        await localAdapterBoundary;
        return assetId === localSyntheticTrackBPolicy.assetId
          ? directoryAsset()
          : null;
      },
      async holdings(request) {
        await localAdapterBoundary;
        return {
          providerId: 'provider:local-synthetic:holdings',
          chainId: request.chainId,
          blockNumber: request.blockNumber,
          blockHash,
          checkedAt: now().toISOString(),
          assets: request.targets.map((target) => ({
            ...target,
            balance: '1000000',
            decimals: 18
          }))
        };
      }
    },
    eligibility: {
      async initiate(request, session) {
        await localAdapterBoundary;
        const verifiedAt = now();
        const handoffId = hashIdentifier(
          `${session.browserSessionRef}:${JSON.stringify(request)}:${verifiedAt.toISOString()}`
        );
        const expiresAt = addSeconds(
          verifiedAt,
          localSyntheticTrackBPolicy.eligibilityTtlSeconds
        );
        eligibilityRecords.set(handoffId, {
          request,
          browserSessionRef: session.browserSessionRef,
          cancelled: false,
          verifiedAt: verifiedAt.toISOString(),
          expiresAt
        });
        return {
          handoffId,
          providerId,
          expiresAt,
          schemaVersion: '1.0.0'
        };
      },
      async status(handoffId, session) {
        await localAdapterBoundary;
        const record = eligibilityRecords.get(handoffId);
        if (
          record === undefined ||
          record.browserSessionRef !== session.browserSessionRef
        ) {
          return {
            status: 'unavailable',
            expiresAt: addSeconds(now(), 30),
            schemaVersion: '1.0.0'
          };
        }
        if (record.cancelled) {
          return {
            status: 'cancelled',
            expiresAt: record.expiresAt,
            schemaVersion: '1.0.0'
          };
        }
        if (Date.parse(record.expiresAt) <= now().getTime()) {
          return {
            status: 'expired',
            expiresAt: record.expiresAt,
            schemaVersion: '1.0.0'
          };
        }
        return {
          status: 'eligible',
          eligibilityId: handoffId,
          wallet: record.request.wallet,
          chainId: record.request.chainId,
          action: record.request.action,
          assetId: record.request.assetId,
          assetContract: record.request.assetContract,
          tokenIn: record.request.tokenIn,
          tokenOut: record.request.tokenOut,
          exactInput: record.request.exactInput,
          providerId,
          verifiedAt: record.verifiedAt,
          expiresAt: record.expiresAt,
          policyId: record.request.policyId,
          policyVersion: record.request.policyVersion,
          schemaVersion: '1.0.0'
        };
      },
      async cancel(handoffId, session) {
        await localAdapterBoundary;
        const record = eligibilityRecords.get(handoffId);
        if (record?.browserSessionRef === session.browserSessionRef) {
          eligibilityRecords.set(handoffId, { ...record, cancelled: true });
        }
      },
      async consumeCallback() {
        await localAdapterBoundary;
        throw new Error(
          'Local synthetic eligibility uses no callback payload.'
        );
      }
    },
    quotes: {
      async quote(request) {
        await localAdapterBoundary;
        const observedAt = now();
        const expiresAt = addSeconds(
          observedAt,
          localSyntheticTrackBPolicy.quoteTtlSeconds
        );
        const requestFingerprint = schemas.hashQuoteRequest(request);
        const exactInput = BigInt(request.exactInput);
        const outputs = [exactInput * 2n] as const;
        return buildTrackBVenueQuoteComparison({
          environment: 'testnet',
          policy: localSyntheticTrackBPolicy,
          request,
          comparisonReferenceBlock: blockNumber,
          comparisonObservedAt: observedAt.toISOString(),
          comparisonExpiresAt: expiresAt,
          quotes: localSyntheticTrackBPolicy.approvedVenues.map(
            (venue, index) => {
              const expectedOutput = outputs[index]!.toString(10);
              return {
                status: 'available',
                venueId: venue.venueId,
                requestFingerprint,
                quoteId: `quote:local-synthetic:uniswap:${blockNumber}`,
                adapterId: venue.adapterId,
                router: venue.router,
                spender: venue.spender,
                chainId: 46630,
                tokenIn: request.tokenIn,
                tokenOut: request.tokenOut,
                exactInput: request.exactInput,
                expectedOutput,
                minimumOutput: deriveTrackBMinimumOutput(
                  expectedOutput,
                  request.slippageBps
                ),
                venueFee: {
                  assetContract: request.tokenIn,
                  amount: (exactInput / 1000n || 1n).toString(10)
                },
                amountBasis: 'net_output_after_venue_fee',
                referenceBlock: blockNumber,
                observedAt: observedAt.toISOString(),
                expiresAt,
                schemaVersion: '1.0.0'
              };
            }
          ),
          schemaVersion: '1.0.0'
        });
      }
    },
    allowance: {
      async observe(input) {
        await localAdapterBoundary;
        const observedAt = now();
        return schemas.allowanceObservationSchema.parse({
          ...input,
          allowance: '0',
          behavior: 'standard',
          blockNumber,
          blockHash,
          observedAt: observedAt.toISOString(),
          expiresAt: addSeconds(
            observedAt,
            localSyntheticTrackBPolicy.allowanceTtlSeconds
          ),
          policyId: localSyntheticTrackBPolicy.policyId,
          policyVersion: localSyntheticTrackBPolicy.policyVersion,
          schemaVersion: '1.0.0'
        });
      }
    },
    dexCalls: {
      codec(venueId) {
        return createLocalSyntheticTrackBDexCalldataCodec(venueId);
      },
      async buildSwap() {
        await localAdapterBoundary;
        throw new Error('The synthetic plan preparer owns swap construction.');
      }
    },
    preflight: {
      async preflight(request) {
        await localAdapterBoundary;
        const existing = preflightRecords.get(request.actionId);
        if (existing !== undefined) return existing;
        const checkedAt = now();
        const expiresAt = addSeconds(
          checkedAt,
          localSyntheticTrackBPolicy.allowanceTtlSeconds
        );
        const result = preflightSchemas
          .responseForRequestSchema(request)
          .parse({
            status: 'available',
            ...request,
            obligations: [
              {
                obligationId: 'obligation:input-token',
                assetId: request.assetId,
                token: request.tokenIn,
                amount: request.exactInput,
                balanceKind: 'public_spendable',
                feeMode: 'not_applicable',
                schemaVersion: '1.0.0'
              }
            ],
            observations: [
              {
                wallet: request.wallet,
                chainId: request.chainId,
                token: request.tokenIn,
                spendableBalance: localSyntheticTrackBPolicy.maximumInput,
                blockNumber: request.referenceBlockNumber,
                blockHash: request.referenceBlockHash,
                source: 'public_rpc',
                observedAt: checkedAt.toISOString(),
                expiresAt,
                schemaVersion: '1.0.0'
              }
            ],
            directorySnapshotId: `directory:local-synthetic:${blockNumber}`,
            economicReleaseId: releaseId,
            checkedAt: checkedAt.toISOString(),
            expiresAt
          });
        preflightRecords.set(request.actionId, result);
        return result;
      }
    },
    plans: {
      async prepare(input) {
        await localAdapterBoundary;
        const createdAt = now();
        const selectedQuote = input.result.quotes.find(
          (quote) => quote.venueId === input.selection.venueId
        );
        if (selectedQuote?.status !== 'available') {
          throw new Error('Synthetic selected quote is unavailable.');
        }
        const planId = hashIdentifier(
          `${input.selection.selectionId}:${createdAt.toISOString()}`
        );
        const result = prepareTrackBSwapTransactionPlan(
          {
            environment: 'testnet',
            policy: localSyntheticTrackBPolicy,
            quoteRequest: input.request,
            quoteResult: input.result,
            selection: input.selection,
            preflightRequest: {
              actionId: input.preflight.actionId,
              wallet: input.preflight.wallet,
              chainId: input.preflight.chainId,
              action: input.preflight.action,
              assetId: input.preflight.assetId,
              tokenIn: input.preflight.tokenIn,
              exactInput: input.preflight.exactInput,
              requestFingerprint: input.preflight.requestFingerprint,
              selectionId: input.preflight.selectionId,
              venueId: input.preflight.venueId,
              quoteId: input.preflight.quoteId,
              slippageBps: input.preflight.slippageBps,
              minimumOutput: input.preflight.minimumOutput,
              deadline: input.preflight.deadline,
              referenceBlockNumber: input.preflight.referenceBlockNumber,
              referenceBlockHash: input.preflight.referenceBlockHash,
              policyId: input.preflight.policyId,
              policyVersion: input.preflight.policyVersion,
              schemaVersion: '1.0.0'
            },
            preflightResult: input.preflight,
            releaseState: releaseObservation(),
            allowanceObservation: input.allowance,
            identifiers: {
              strategy: 'approve_exact_then_swap',
              planId,
              approveStepId: 'step:approve-exact',
              swapStepId: 'step:swap',
              schemaVersion: '1.0.0'
            },
            createdAt: createdAt.toISOString(),
            expiresAt: minimumInstant(
              addSeconds(createdAt, 20),
              selectedQuote.expiresAt,
              input.preflight.expiresAt,
              input.allowance.expiresAt,
              input.request.deadline
            ),
            schemaVersion: '1.0.0'
          },
          createLocalSyntheticTrackBDexCalldataCodec(input.selection.venueId),
          createdAt
        );
        if (!result.ok) throw new Error(result.error.reason);
        plans.set(result.value.planId, {
          observedAt: createdAt.toISOString(),
          cancelled: false
        });
        return result.value;
      }
    },
    gas: {
      async preflight() {
        await localAdapterBoundary;
        throw new Error('Network fee preflight is browser-owned.');
      }
    },
    planStatus: {
      async status(planId) {
        await localAdapterBoundary;
        const plan = plans.get(planId);
        return schemas.publicPlanStatusSchema.parse({
          planId,
          status: plan?.cancelled ? 'expired' : 'prepared',
          observedAt: now().toISOString(),
          schemaVersion: '1.0.0'
        });
      },
      async cancel(planId) {
        await localAdapterBoundary;
        const plan = plans.get(planId);
        if (plan !== undefined) {
          plans.set(planId, { ...plan, cancelled: true });
        }
      }
    },
    receipts: {
      async getReceipt(transactionHash) {
        await localAdapterBoundary;
        return {
          transactionHash,
          network: {
            name: 'Robinhood Chain Testnet',
            chainId: 46630,
            gasAsset: 'ETH'
          },
          status: 'final',
          blockNumber,
          blockHash,
          assetDeltas: [],
          paymentDeltas: [],
          policyReferenceId: localSyntheticTrackBPolicy.policyId,
          recordStatus: 'not_configured',
          source: 'observed_onchain',
          observedAt: now().toISOString()
        };
      }
    },
    release: {
      async getState() {
        await localAdapterBoundary;
        return releaseObservation();
      }
    }
  };

  return Object.freeze(services);
}
