import {
  approvedAaplTrackBPolicy,
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  economicReleaseStateObservationSchema,
  prepareTrackBSwapTransactionPlan,
  receiptResponseSchema,
  selectTrackBAllowanceStrategy,
  type TrackBActionPreflightResult,
  type TrackBEligibilityInitiationRequest,
  type TrackBQuotePort,
  type TrackBRouterServices
} from '@project-dino/contracts';
import {
  approvedAaplUniswapV3Config,
  approvedAaplUniswapV3PoolBinding,
  createUniswapV3TrackBSwapCodec,
  type ApprovedStockTokenUniswapMarket,
  type RobinhoodStockTokenListPort
} from '@project-dino/observation';
import { createHash } from 'node:crypto';
import type { UniswapLiveChainReader } from './uniswap-live-rpc.js';

const releaseId = 'release:track-b:stock-token-usdg:1';
const eligibilityProviderId = 'provider:dino:public-market-availability';
const sourceIds = [
  'source:robinhood-official-feed',
  'source:rpc-provider-primary'
] as const;

type Options = Readonly<{
  markets?: readonly ApprovedStockTokenUniswapMarket[];
  robinhood: RobinhoodStockTokenListPort;
  quotes: TrackBQuotePort;
  chain: UniswapLiveChainReader;
  releaseEnabled: boolean;
  finalityConfirmations: number;
  clock?: () => Date;
}>;

const defaultAaplMarket: ApprovedStockTokenUniswapMarket = Object.freeze({
  symbol: 'AAPL',
  assetId: approvedAaplTrackBPolicy.assetId,
  poolBinding: approvedAaplUniswapV3PoolBinding,
  config: approvedAaplUniswapV3Config,
  policy: approvedAaplTrackBPolicy
});

function hashIdentifier(value: string): `0x${string}` {
  return `0x${createHash('sha256').update(value).digest('hex')}`;
}

function addSeconds(instant: Date, seconds: number): string {
  return new Date(instant.getTime() + seconds * 1000).toISOString();
}

function minimumInstant(...values: string[]): string {
  return new Date(Math.min(...values.map(Date.parse))).toISOString();
}

function sameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function createUniswapLiveEconomicServices(
  options: Options
): TrackBRouterServices {
  if (
    typeof options.robinhood?.list !== 'function' ||
    typeof options.quotes?.quote !== 'function' ||
    typeof options.chain?.referenceBlock !== 'function' ||
    !Number.isSafeInteger(options.finalityConfirmations) ||
    options.finalityConfirmations < 1 ||
    options.finalityConfirmations > 10_000
  ) {
    throw new Error('Uniswap live service dependencies are invalid.');
  }
  const clock = options.clock ?? (() => new Date());
  const marketInputs =
    options.markets === undefined ? [defaultAaplMarket] : options.markets;
  if (marketInputs.length === 0) {
    throw new Error('Uniswap live market registry is empty.');
  }
  const markets = marketInputs.map((market) =>
    Object.freeze({
      ...market,
      schemas: createTrackBRouterSchemas('mainnet', market.policy),
      preflightSchemas: createTrackBActionPreflightSchemas(
        'mainnet',
        market.policy
      ),
      codec: createUniswapV3TrackBSwapCodec(market.config)
    })
  );
  const defaultMarket = markets[0]!;
  const schemas = defaultMarket.schemas;
  const marketsByAssetId = new Map(
    markets.map((market) => [market.assetId.toLowerCase(), market])
  );
  if (marketsByAssetId.size !== markets.length) {
    throw new Error('Uniswap live market registry contains a duplicate asset.');
  }
  const marketForAssetId = (assetId: string) => {
    const market = marketsByAssetId.get(assetId.toLowerCase());
    if (market === undefined) {
      throw new Error('The requested market is not enabled.');
    }
    return market;
  };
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
  const preflights = new Map<string, TrackBActionPreflightResult>();

  const now = () => {
    const value = clock();
    if (
      !(value instanceof Date) ||
      Reflect.getPrototypeOf(value) !== Date.prototype ||
      !Number.isFinite(value.getTime())
    ) {
      throw new Error('Uniswap live clock is invalid.');
    }
    return value;
  };

  const requireOfficialAsset = async (
    market: (typeof markets)[number],
    officialAssets?: Awaited<ReturnType<RobinhoodStockTokenListPort['list']>>
  ) => {
    const assets = officialAssets ?? (await options.robinhood.list());
    const asset = assets.find(
      (candidate) =>
        candidate.assetId === market.policy.assetId &&
        sameAddress(candidate.contractAddress, market.policy.assetContract)
    );
    if (asset?.status !== 'active') {
      throw new Error('The approved Stock Token is not active.');
    }
    if (asset.pendingMultiplier !== null) {
      throw new Error(
        'The approved Stock Token has a pending corporate-action multiplier.'
      );
    }
    return asset;
  };

  const releaseObservation = () => {
    const observedAt = new Date(now().getTime() - 1_000);
    return economicReleaseStateObservationSchema.parse({
      releaseId,
      track: 'track_b' as const,
      environment: 'mainnet' as const,
      chainId: 4663 as const,
      policyId: defaultMarket.policy.policyId,
      policyVersion: defaultMarket.policy.policyVersion,
      state: options.releaseEnabled
        ? {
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
          }
        : {
            state: 'cold' as const,
            newEntryAllowed: false as const,
            exitEntitlementsRemainValid: false as const,
            requiredDependencies: []
          },
      observedAt: observedAt.toISOString(),
      expiresAt: addSeconds(observedAt, 300),
      schemaVersion: '1.0.0' as const
    });
  };
  const preflightReleases = new Map<
    string,
    ReturnType<typeof releaseObservation>
  >();

  const directoryAsset = async (
    market: (typeof markets)[number],
    referenceBlockNumber?: string,
    officialAssets?: Awaited<ReturnType<RobinhoodStockTokenListPort['list']>>,
    referenceBlock?: Readonly<{ number: string; hash: `0x${string}` }>
  ) => {
    const [asset, block] = await Promise.all([
      requireOfficialAsset(market, officialAssets),
      referenceBlock ??
        (referenceBlockNumber === undefined
          ? options.chain.referenceBlock()
          : options.chain.block(referenceBlockNumber))
    ]);
    const [codeHash, decimals] = await Promise.all([
      options.chain.codeHash(asset.contractAddress, block.number),
      options.chain.decimals(asset.contractAddress, block.number)
    ]);
    if (
      codeHash.toLowerCase() !==
        market.poolBinding.stockTokenCodeHash.toLowerCase() ||
      decimals !== market.poolBinding.stockTokenDecimals
    ) {
      throw new Error('The approved Stock Token contract does not match.');
    }
    const observedAt = now();
    return {
      observationId: `directory-observation:${market.symbol.toLowerCase()}:${block.number}`,
      environment: 'mainnet' as const,
      chainId: 4663 as const,
      registryId: 'registry:robinhood-official-stock-tokens',
      registryEntryId: `registry-entry:robinhood:${market.symbol.toLowerCase()}`,
      assetId: asset.assetId,
      contractAddress: asset.contractAddress,
      codeHash,
      name: asset.name,
      symbol: asset.symbol,
      decimals,
      state: 'verified' as const,
      reason: 'exact_provider_agreement' as const,
      sourceIds: [...sourceIds] as [string, string],
      referenceBlock: block.number,
      referenceHash: block.hash,
      observedAt: observedAt.toISOString(),
      expiresAt: addSeconds(observedAt, 30),
      economicallyEligible: false as const,
      schemaVersion: '1.0.0' as const
    };
  };

  const services: TrackBRouterServices = {
    directory: {
      async list(request) {
        const [officialAssets, referenceBlock] = await Promise.all([
          options.robinhood.list(),
          options.chain.referenceBlock()
        ]);
        const observations = await Promise.allSettled(
          markets.map((market) =>
            directoryAsset(
              market,
              referenceBlock.number,
              officialAssets,
              referenceBlock
            )
          )
        );
        const assets = observations.flatMap((result) =>
          result.status === 'fulfilled' ? [result.value] : []
        );
        if (assets.length === 0) {
          throw new Error(
            'No approved Stock Token market passed current validation.'
          );
        }
        const query = request.query?.toLowerCase();
        const filtered = assets
          .filter(
            (asset) =>
              (query === undefined ||
                asset.name.toLowerCase().includes(query) ||
                asset.symbol.toLowerCase().includes(query) ||
                asset.assetId.toLowerCase().includes(query) ||
                asset.contractAddress.toLowerCase().includes(query)) &&
              (request.states === undefined ||
                request.states.includes(asset.state)) &&
              (request.afterAssetId === undefined ||
                asset.assetId > request.afterAssetId)
          )
          .sort((left, right) => left.assetId.localeCompare(right.assetId))
          .slice(0, request.limit);
        return {
          items: filtered,
          asOf: now().toISOString()
        };
      },
      async detail(assetId) {
        const market = marketsByAssetId.get(assetId.toLowerCase());
        return market === undefined ? null : directoryAsset(market);
      },
      async holdings(request) {
        const block = await options.chain.block(request.blockNumber);
        const assets = await Promise.all(
          request.targets.map(async (target) => ({
            ...target,
            balance: await options.chain.balance(
              target.contractAddress,
              request.address,
              request.blockNumber
            ),
            decimals: await options.chain.decimals(
              target.contractAddress,
              request.blockNumber
            )
          }))
        );
        return {
          providerId: 'provider:rpc-primary:holdings',
          chainId: request.chainId,
          blockNumber: block.number,
          blockHash: block.hash,
          checkedAt: now().toISOString(),
          assets
        };
      }
    },
    eligibility: {
      async initiate(request, session) {
        const market = marketForAssetId(request.assetId);
        await requireOfficialAsset(market);
        if (
          !options.releaseEnabled ||
          request.chainId !== 4663 ||
          request.action !== 'swap' ||
          request.assetId !== market.policy.assetId ||
          !sameAddress(request.assetContract, market.policy.assetContract) ||
          !sameAddress(request.tokenIn, market.policy.tokenIn) ||
          !sameAddress(request.tokenOut, market.policy.tokenOut) ||
          request.policyId !== market.policy.policyId ||
          request.policyVersion !== market.policy.policyVersion
        ) {
          throw new Error('The requested market is not enabled.');
        }
        const verifiedAt = now();
        const handoffId = hashIdentifier(
          `${session.browserSessionRef}:${JSON.stringify(request)}:${verifiedAt.toISOString()}`
        );
        const expiresAt = addSeconds(
          verifiedAt,
          market.policy.eligibilityTtlSeconds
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
          providerId: eligibilityProviderId,
          expiresAt,
          schemaVersion: '1.0.0'
        };
      },
      status(handoffId, session) {
        const record = eligibilityRecords.get(handoffId);
        if (
          record === undefined ||
          record.browserSessionRef !== session.browserSessionRef
        ) {
          return Promise.resolve({
            status: 'unavailable',
            expiresAt: addSeconds(now(), 30),
            schemaVersion: '1.0.0'
          });
        }
        if (record.cancelled) {
          return Promise.resolve({
            status: 'cancelled',
            expiresAt: record.expiresAt,
            schemaVersion: '1.0.0'
          });
        }
        if (Date.parse(record.expiresAt) <= now().getTime()) {
          return Promise.resolve({
            status: 'expired',
            expiresAt: record.expiresAt,
            schemaVersion: '1.0.0'
          });
        }
        return Promise.resolve({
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
          providerId: eligibilityProviderId,
          verifiedAt: record.verifiedAt,
          expiresAt: record.expiresAt,
          policyId: record.request.policyId,
          policyVersion: record.request.policyVersion,
          schemaVersion: '1.0.0'
        });
      },
      cancel(handoffId, session) {
        const record = eligibilityRecords.get(handoffId);
        if (record?.browserSessionRef === session.browserSessionRef) {
          eligibilityRecords.set(handoffId, { ...record, cancelled: true });
        }
        return Promise.resolve();
      },
      consumeCallback() {
        return Promise.reject(
          new Error('Public market availability has no callback payload.')
        );
      }
    },
    quotes: options.quotes,
    allowance: {
      async observe(input) {
        const block = await options.chain.referenceBlock();
        const allowance = await options.chain.allowance(
          input.token,
          input.wallet,
          input.spender,
          block.number
        );
        const observedAt = now();
        return schemas.allowanceObservationSchema.parse({
          ...input,
          allowance,
          behavior: 'standard',
          blockNumber: block.number,
          blockHash: block.hash,
          observedAt: observedAt.toISOString(),
          expiresAt: addSeconds(
            observedAt,
            defaultMarket.policy.allowanceTtlSeconds
          ),
          policyId: defaultMarket.policy.policyId,
          policyVersion: defaultMarket.policy.policyVersion,
          schemaVersion: '1.0.0'
        });
      }
    },
    dexCalls: {
      codec(venueId, assetId) {
        const market =
          assetId === undefined ? defaultMarket : marketForAssetId(assetId);
        if (venueId !== market.config.venueId) {
          throw new Error('The selected Uniswap venue is not approved.');
        }
        return market.codec;
      },
      buildSwap() {
        return Promise.reject(
          new Error('The transaction plan preparer owns swap construction.')
        );
      }
    },
    preflight: {
      async preflight(request) {
        const market = marketForAssetId(request.assetId);
        const existing = preflights.get(request.actionId);
        if (existing !== undefined) return existing;
        const checkedAt = now();
        const [asset, block, balance] = await Promise.all([
          directoryAsset(market, request.referenceBlockNumber),
          options.chain.block(request.referenceBlockNumber),
          options.chain.balance(
            request.tokenIn,
            request.wallet,
            request.referenceBlockNumber
          )
        ]);
        const release = releaseObservation();
        if (
          !options.releaseEnabled ||
          block.hash.toLowerCase() !==
            request.referenceBlockHash.toLowerCase() ||
          asset.referenceHash.toLowerCase() !==
            request.referenceBlockHash.toLowerCase() ||
          release.state.state !== 'entry_and_exit'
        ) {
          throw new Error('Current transaction prerequisites are unavailable.');
        }
        const expiresAt = minimumInstant(
          addSeconds(checkedAt, market.policy.allowanceTtlSeconds),
          request.deadline,
          asset.expiresAt,
          release.expiresAt
        );
        const response = market.preflightSchemas
          .responseForRequestSchema(request)
          .parse({
            status:
              BigInt(balance) >= BigInt(request.exactInput)
                ? 'available'
                : 'blocked',
            ...(BigInt(balance) >= BigInt(request.exactInput)
              ? {}
              : { reason: 'insufficient_balance' }),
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
                spendableBalance: balance,
                blockNumber: block.number,
                blockHash: block.hash,
                source: 'public_rpc',
                observedAt: checkedAt.toISOString(),
                expiresAt,
                schemaVersion: '1.0.0'
              }
            ],
            directorySnapshotId: asset.observationId,
            economicReleaseId: release.releaseId,
            checkedAt: checkedAt.toISOString(),
            expiresAt
          });
        preflights.set(request.actionId, response);
        preflightReleases.set(request.actionId, release);
        return response;
      }
    },
    plans: {
      prepare(input) {
        const market = marketForAssetId(input.request.assetId);
        const createdAt = now();
        const quote = input.result.quotes.find(
          (candidate) => candidate.venueId === input.selection.venueId
        );
        if (quote?.status !== 'available') {
          throw new Error('The selected Uniswap quote is unavailable.');
        }
        const preflightRelease = preflightReleases.get(
          input.preflight.actionId
        );
        if (
          preflightRelease === undefined ||
          preflightRelease.releaseId !== input.preflight.economicReleaseId
        ) {
          throw new Error('The preflight release snapshot is unavailable.');
        }
        const allowanceStrategy = selectTrackBAllowanceStrategy(
          input.allowance,
          input.request.exactInput
        );
        if (allowanceStrategy.status !== 'ready') {
          throw new Error(allowanceStrategy.reason);
        }
        const planId = hashIdentifier(
          `${input.selection.selectionId}:${createdAt.toISOString()}`
        );
        const baseIdentifiers = {
          strategy: allowanceStrategy.strategy,
          planId,
          swapStepId: 'step:swap',
          schemaVersion: '1.0.0' as const
        };
        const identifiers =
          allowanceStrategy.strategy === 'swap_only'
            ? baseIdentifiers
            : allowanceStrategy.strategy === 'approve_exact_then_swap'
              ? { ...baseIdentifiers, approveStepId: 'step:approve-exact' }
              : {
                  ...baseIdentifiers,
                  resetStepId: 'step:approve-reset',
                  approveStepId: 'step:approve-exact'
                };
        const result = prepareTrackBSwapTransactionPlan(
          {
            environment: 'mainnet',
            policy: market.policy,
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
            releaseState: preflightRelease,
            allowanceObservation: input.allowance,
            identifiers,
            createdAt: createdAt.toISOString(),
            expiresAt: minimumInstant(
              addSeconds(createdAt, market.policy.planTtlSeconds),
              quote.expiresAt,
              input.preflight.expiresAt,
              input.allowance.expiresAt,
              input.request.deadline
            ),
            schemaVersion: '1.0.0'
          },
          market.codec,
          createdAt
        );
        if (!result.ok) throw new Error(result.error.reason);
        plans.set(result.value.planId, {
          observedAt: createdAt.toISOString(),
          cancelled: false
        });
        return Promise.resolve(result.value);
      }
    },
    gas: {
      preflight() {
        return Promise.reject(
          new Error('Network fee preflight is browser-owned.')
        );
      }
    },
    planStatus: {
      status(planId) {
        const plan = plans.get(planId);
        return Promise.resolve(
          schemas.publicPlanStatusSchema.parse({
            planId,
            status: plan?.cancelled ? 'expired' : 'prepared',
            observedAt: now().toISOString(),
            schemaVersion: '1.0.0'
          })
        );
      },
      cancel(planId) {
        const plan = plans.get(planId);
        if (plan !== undefined) {
          plans.set(planId, { ...plan, cancelled: true });
        }
        return Promise.resolve();
      }
    },
    receipts: {
      async getReceipt(transactionHash) {
        const observedAt = now().toISOString();
        const observation = await options.chain.receipt(
          transactionHash,
          options.finalityConfirmations
        );
        if (observation === null) return null;
        return receiptResponseSchema.parse({
          transactionHash: observation.transactionHash,
          network: {
            name: 'Robinhood Chain',
            chainId: 4663,
            gasAsset: 'ETH'
          },
          status: !observation.canonical
            ? 'orphaned'
            : !observation.succeeded
              ? 'failed'
              : observation.confirmations >= options.finalityConfirmations
                ? 'final'
                : 'pending',
          blockNumber: observation.blockNumber,
          blockHash: observation.blockHash,
          assetDeltas: [],
          paymentDeltas: [],
          policyReferenceId: defaultMarket.policy.policyId,
          recordStatus: 'not_configured',
          source: 'observed_onchain',
          observedAt
        });
      }
    },
    release: {
      getState() {
        return Promise.resolve(releaseObservation());
      }
    }
  };

  return Object.freeze(services);
}
