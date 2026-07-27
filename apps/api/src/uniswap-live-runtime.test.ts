import { describe, expect, it } from 'vitest';
import {
  createUniswapLiveRuntime,
  readUniswapLiveRuntimeConfig
} from './uniswap-live-runtime.js';
import type { TrackBRpcTransport } from '@project-dino/observation';

const localConfig = {
  NODE_ENV: 'development',
  DINO_TRACK_B_MODE: 'uniswap_live',
  DINO_APP_ORIGIN: 'http://127.0.0.1:5174',
  DINO_TRACK_B_RELEASE_ENABLED: 'true',
  DINO_PRIMARY_RPC_OPERATOR: 'operator:robinhood-public',
  DINO_PRIMARY_RPC_URL: 'https://rpc.mainnet.chain.robinhood.com'
} as const;

const blockHash = `0x${'a'.repeat(64)}`;
const liveTransport: TrackBRpcTransport = (_provider, method) => {
  if (method === 'eth_chainId') return Promise.resolve('0x1237');
  if (method === 'eth_blockNumber') return Promise.resolve('0x64');
  if (method === 'eth_getBlockByNumber') {
    return Promise.resolve({ number: '0x64', hash: blockHash });
  }
  return Promise.reject(new Error(`Unexpected RPC method: ${method}`));
};

describe('Uniswap live runtime configuration', () => {
  it('stays cold unless local live mode is explicitly selected', () => {
    expect(
      readUniswapLiveRuntimeConfig({ NODE_ENV: 'development' })
    ).toBeNull();
  });

  it('accepts one provider for explicit local live evidence', () => {
    expect(readUniswapLiveRuntimeConfig(localConfig)).toMatchObject({
      appOrigin: 'http://127.0.0.1:5174',
      finalityConfirmations: 12,
      nodeEnvironment: 'development',
      rpcTimeoutMs: 5000,
      providers: [
        {
          operatorId: 'operator:robinhood-public',
          origin: 'https://rpc.mainnet.chain.robinhood.com'
        }
      ]
    });
  });

  it('accepts the owner-approved single-provider production release', () => {
    expect(
      readUniswapLiveRuntimeConfig({
        ...localConfig,
        DINO_TRACK_B_PRODUCTION_APPROVED: 'true'
      })
    ).toMatchObject({
      nodeEnvironment: 'production',
      providers: [{ operatorId: 'operator:robinhood-public' }]
    });
  });

  it('requires explicit Track B approval in a production node environment', () => {
    expect(() =>
      readUniswapLiveRuntimeConfig({ ...localConfig, NODE_ENV: 'production' })
    ).toThrow();
  });

  it('rejects incomplete provider pairs', () => {
    expect(() =>
      readUniswapLiveRuntimeConfig({
        ...localConfig,
        DINO_SECONDARY_RPC_OPERATOR: 'operator:two'
      })
    ).toThrow();
  });

  it('composes every approved live-quoteable Stock Token market', () => {
    const config = readUniswapLiveRuntimeConfig(localConfig);
    if (config === null) throw new Error('Live config is missing.');

    const runtime = createUniswapLiveRuntime(config);

    expect(runtime.state).toBe('entry_and_exit');
    if (runtime.state !== 'entry_and_exit') throw new Error('unreachable');
    expect(runtime.routes.policies).toHaveLength(63);
    expect(
      runtime.routes.policies.some(
        ({ assetId }) =>
          assetId ===
          '0x00000000000000000000000000000000915f477416294f5099a5e0e09f327ce5'
      )
    ).toBe(true);
  });

  it('reports a current block without claiming independent agreement for one provider', async () => {
    const config = readUniswapLiveRuntimeConfig(localConfig);
    if (config === null) throw new Error('Live config is missing.');
    const runtime = createUniswapLiveRuntime(config, {
      clock: () => new Date('2026-07-27T20:00:00.000Z'),
      transport: liveTransport
    });
    if (runtime.state !== 'entry_and_exit' || !runtime.networkStatus) {
      throw new Error('Live network monitoring is missing.');
    }

    await expect(runtime.networkStatus.getNetworkStatus()).resolves.toEqual({
      networkName: 'Robinhood Chain',
      chainId: 4663,
      status: 'degraded',
      latestObservedBlock: 100,
      providerAgreement: 'unknown',
      accessEnabled: false,
      checkedAt: '2026-07-27T20:00:00.000Z'
    });
  });

  it('claims provider agreement only after two independent providers return the same block', async () => {
    const config = readUniswapLiveRuntimeConfig({
      ...localConfig,
      DINO_SECONDARY_RPC_OPERATOR: 'operator:independent-secondary',
      DINO_SECONDARY_RPC_URL: 'https://rpc-secondary.example.test'
    });
    if (config === null) throw new Error('Live config is missing.');
    const runtime = createUniswapLiveRuntime(config, {
      clock: () => new Date('2026-07-27T20:00:00.000Z'),
      transport: liveTransport
    });
    if (runtime.state !== 'entry_and_exit' || !runtime.networkStatus) {
      throw new Error('Live network monitoring is missing.');
    }

    await expect(
      runtime.networkStatus.getNetworkStatus()
    ).resolves.toMatchObject({
      status: 'healthy',
      latestObservedBlock: 100,
      providerAgreement: 'agreed'
    });
  });
});
