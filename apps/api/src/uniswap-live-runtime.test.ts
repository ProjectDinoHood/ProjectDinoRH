import { describe, expect, it } from 'vitest';
import {
  createUniswapLiveRuntime,
  readUniswapLiveRuntimeConfig
} from './uniswap-live-runtime.js';

const localConfig = {
  NODE_ENV: 'development',
  DINO_TRACK_B_MODE: 'uniswap_live',
  DINO_APP_ORIGIN: 'http://127.0.0.1:5174',
  DINO_TRACK_B_RELEASE_ENABLED: 'true',
  DINO_PRIMARY_RPC_OPERATOR: 'operator:robinhood-public',
  DINO_PRIMARY_RPC_URL: 'https://rpc.mainnet.chain.robinhood.com'
} as const;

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
});
