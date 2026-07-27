import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('web economic runtime registry', () => {
  it('resolves an exact live runtime for approved NVDA and none for unsafe MSFT', async () => {
    vi.stubEnv('VITE_DINO_TRACK_B_MODE', 'uniswap_live');
    vi.resetModules();
    const { economicRuntimeForAsset } = await import('./economic-runtime.js');

    const nvda = economicRuntimeForAsset(
      '0x00000000000000000000000000000000915f477416294f5099a5e0e09f327ce5'
    );

    expect(nvda?.policy.tokenOut).toBe(
      '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC'
    );
    expect(nvda?.config?.fee).toBe(500);
    expect(
      economicRuntimeForAsset(
        '0x00000000000000000000000000000000307bb0113ca54f93adf80f4ff2bf681a'
      )
    ).toBeUndefined();
  });
});
