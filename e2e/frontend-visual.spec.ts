import { expect, test, type Page } from '@playwright/test';

const address = `0x${'3'.repeat(40)}`;
const bytes32 = (character: string) => `0x${character.repeat(64)}`;

const directoryAsset = {
  observationId: 'directory-observation:asset-a:100',
  environment: 'testnet',
  chainId: 46630,
  registryId: 'registry:synthetic:1',
  registryEntryId: 'registry-entry:asset-a',
  assetId: 'asset:a',
  contractAddress: address,
  codeHash: bytes32('4'),
  name: 'Synthetic Stock Token',
  symbol: 'SST',
  decimals: 18,
  state: 'verified',
  reason: 'exact_provider_agreement',
  sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
  referenceBlock: '100',
  referenceHash: bytes32('2'),
  observedAt: '2026-07-21T12:00:00.000Z',
  expiresAt: '2026-07-21T12:05:00.000Z',
  economicallyEligible: false,
  schemaVersion: '1.0.0'
} as const;

const robinhoodAsset = {
  assetId: '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
  chainId: 4663,
  contractAddress: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
  name: 'Apple • Robinhood Token',
  symbol: 'AAPL',
  currentMultiplier: '1.000000000000000000',
  pendingMultiplier: null,
  logoUrl: 'https://api.robinhood.com/static/aapl.png',
  status: 'active',
  tradingCapabilities: null,
  source: 'robinhood_official_feed'
} as const;

async function routePublicData(page: Page) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/directory/assets') {
      await route.fulfill({
        json: {
          items: [directoryAsset],
          asOf: '2026-07-21T12:00:00.000Z'
        }
      });
      return;
    }
    if (url.pathname === '/api/directory/assets/asset%3Aa') {
      await route.fulfill({ json: directoryAsset });
      return;
    }
    if (url.pathname === '/api/robinhood/stock-tokens') {
      await route.fulfill({
        json: {
          items: [robinhoodAsset],
          total: 1,
          nextAfterAssetId: null,
          asOf: '2026-07-22T18:30:00.000Z',
          sourceUrl: 'https://api.robinhood.com/rhj/assets',
          schemaVersion: '1.0.0'
        }
      });
      return;
    }
    if (
      url.pathname ===
      `/api/robinhood/stock-tokens/${robinhoodAsset.assetId}/analytics`
    ) {
      await route.fulfill({
        json: {
          assetId: robinhoodAsset.assetId,
          chainId: 4663,
          symbol: robinhoodAsset.symbol,
          poolAddress: `0x${'5'.repeat(40)}`,
          stockTokenAddress: robinhoodAsset.contractAddress,
          usdGAddress: `0x${'6'.repeat(40)}`,
          feeTier: 10_000,
          indexedBlock: 18_402_110,
          indexedBlockHash: bytes32('7'),
          current: {
            stockTokenPriceUsdG: '211.4',
            activeLiquidityRaw: '1234',
            stockTokenLocked: '10',
            usdGLocked: '2114',
            cumulativeStockTokenVolume: '100',
            cumulativeUsdGVolume: '21140',
            transactionCount: 42
          },
          daily: [
            {
              periodStartUnix: 1_785_110_400,
              stockTokenPriceUsdG: '209.2',
              stockTokenVolume: '2',
              usdGVolume: '418.4',
              swapCount: 2
            },
            {
              periodStartUnix: 1_785_196_800,
              stockTokenPriceUsdG: '211.4',
              stockTokenVolume: '3',
              usdGVolume: '634.2',
              swapCount: 3
            }
          ],
          asOf: '2026-07-22T18:30:00.000Z',
          source: 'dino_dual_rpc_index',
          hasIndexingErrors: false,
          schemaVersion: '1.0.0'
        }
      });
      return;
    }
    if (url.pathname === '/api/network/status') {
      await route.fulfill({
        json: {
          networkName: 'Synthetic testnet',
          chainId: 46630,
          status: 'healthy',
          latestObservedBlock: 100,
          providerAgreement: 'agreed',
          accessEnabled: false,
          checkedAt: '2026-07-21T12:00:00.000Z'
        }
      });
      return;
    }
    if (url.pathname === '/api/alerts') {
      await route.fulfill({
        json: { data: [], asOf: '2026-07-21T12:00:00.000Z' }
      });
      return;
    }
    await route.fulfill({ status: 503, json: { error: 'unavailable' } });
  });
}

test.beforeEach(async ({ page }) => {
  await routePublicData(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('preserves the ZIP-native landing composition with truthful Track B copy', async ({
  page
}) => {
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto('/');

  await expect(
    page.getByRole('heading', {
      level: 1,
      name: 'On-chain Stock Tokens. Existing DEX liquidity. Your wallet stays in control.'
    })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Explore Stock Tokens' })
  ).toHaveAttribute('href', '/dashboard');
  const heroVideo = page.locator('video').first();
  await expect(heroVideo).toHaveAttribute(
    'src',
    '/__l5e/assets-v1/6553469a-809d-47fd-a55c-80fe4e4f6554/hero-bg.mp4'
  );
  await expect(heroVideo).toHaveAttribute(
    'poster',
    '/images/hero-video-still.png'
  );
  await expect
    .poll(() =>
      heroVideo.evaluate((element) => {
        if (!(element instanceof HTMLVideoElement)) {
          throw new Error('Expected the ZIP hero to remain a video element');
        }
        return {
          readyState: element.readyState,
          width: element.videoWidth,
          height: element.videoHeight
        };
      })
    )
    .toEqual({ readyState: 4, width: 1880, height: 1080 });
  await expect(page.getByText('No tokenomics layer.')).toBeVisible();
  await expect(
    page.getByText(/bounties paid|start earning|GPU auto/i)
  ).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test('renders every frozen production route with source-labelled live directory data', async ({
  page
}) => {
  const routes = [
    ['/dashboard', 'Overview'],
    ['/dashboard/records?status=active', 'Stock Tokens'],
    ['/dashboard/explorer?asset=asset%3Aa', 'Asset details'],
    ['/dashboard/compare', 'Compare'],
    ['/dashboard/verify', 'Portfolio'],
    ['/dashboard/disputes', 'Stock Tokens'],
    ['/dashboard/audit', 'Receipts'],
    ['/dashboard/api', 'Network status'],
    ['/dashboard/settings', 'Settings']
  ] as const;

  for (const [path, heading] of routes) {
    await page.goto(path);
    await expect(
      page.getByRole('heading', { level: 1, name: heading })
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText(
      'Robinhood Chain · live'
    );
  }

  await page.goto('/dashboard/records?status=active');
  await expect(page.getByText('Official Robinhood feed').first()).toBeVisible();
  await expect(page.getByText(/· chain 4663/).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/RHSYN|chain 46630/i);
  await expect(page).toHaveURL(/status=active/);

  await page.goto('/dashboard/disputes');
  await expect(
    page.getByRole('button', { name: 'No approved liquidity pool' })
  ).toBeDisabled();
});

test('keeps every active route and primary control localized in Simplified Chinese', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium');

  await page.goto('/');
  await page
    .getByRole('button', {
      name: 'Switch site language to Simplified Chinese'
    })
    .first()
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: '链上股票代币。使用现有 DEX 流动性。控制权始终在您的钱包中。'
    })
  ).toBeVisible();

  await page.getByRole('button', { name: '连接钱包' }).click();
  const walletDialog = page.getByRole('dialog', { name: '连接钱包' });
  await expect(walletDialog).toBeVisible();
  await expect(
    walletDialog.getByRole('button', { name: '关闭' })
  ).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(
    walletDialog.getByRole('button', { name: /Coinbase Wallet/ })
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(
    walletDialog.getByRole('button', { name: '关闭' })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(walletDialog).toBeHidden();

  await page.setViewportSize({ width: 320, height: 844 });
  const routes = [
    ['/dashboard', '概览'],
    ['/dashboard/records', '股票代币'],
    ['/dashboard/explorer', '资产详情'],
    ['/dashboard/compare', '对比'],
    ['/dashboard/verify', '投资组合'],
    ['/dashboard/disputes', '股票代币'],
    ['/dashboard/audit', '交易凭证'],
    ['/dashboard/api', '网络状态'],
    ['/dashboard/intelligence', 'DINO Intelligence'],
    ['/dashboard/pools', '流动性池市场'],
    ['/dashboard/settings', '设置']
  ] as const;

  for (const [path, heading] of routes) {
    await page.goto(path);
    await expect(
      page.getByRole('heading', { level: 1, name: heading })
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
      )
      .toBeLessThanOrEqual(0);
    await expect(
      page.getByRole('button', { name: '将网站语言切换为英语' })
    ).toBeVisible();
  }

  await page.goto('/missing-route');
  await expect(page.getByText('抱歉，找不到该页面')).toBeVisible();
  await expect(page.getByRole('link', { name: '返回首页' })).toBeVisible();
});

test('reflows at the complete responsive threshold matrix', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium');
  const sizes = [
    [1440, 900],
    [390, 844],
    [639, 844],
    [640, 844],
    [641, 844],
    [767, 844],
    [768, 844],
    [769, 844],
    [1023, 900],
    [1024, 900],
    [1025, 900]
  ] as const;

  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto('/dashboard/records?q=synthetic');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Stock Tokens' })
    ).toBeVisible();
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth
    );
    expect(
      overflow,
      `${width}x${height} horizontal overflow`
    ).toBeLessThanOrEqual(1);
  }
});

test('keeps overview card columns flush without a dead-space row', async ({
  page
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-chromium');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard');

  const panelFor = (name: string) =>
    page
      .getByRole('heading', { level: 3, name })
      .locator('..')
      .locator('..')
      .locator('..');
  const tokenBoard = await panelFor('Token board').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom
    };
  });
  const chainPulse = await panelFor('Chain pulse').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom
    };
  });
  const chainGates = await panelFor('Chain & gates').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom
    };
  });
  const chainActivity = await panelFor('Chain activity').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom
    };
  });

  expect(Math.abs(tokenBoard.top - chainPulse.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(tokenBoard.bottom - chainGates.bottom)).toBeLessThanOrEqual(
    1
  );
  expect(chainActivity.top - tokenBoard.bottom).toBe(20);
  expect(chainActivity.left).toBe(tokenBoard.left);
  expect(chainActivity.right).toBe(chainGates.right);
});

test('opens the reduced-motion mobile navigation without an off-canvas frame', async ({
  page
}, testInfo) => {
  test.skip(
    !['mobile-chromium', 'mobile-webkit'].includes(testInfo.project.name)
  );
  await page.goto('/dashboard');
  const opener = page.getByRole('button', { name: 'Open menu' });
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await opener.click();

  const drawer = page.getByRole('dialog', {
    name: 'Dashboard navigation'
  });
  await drawer.waitFor({ state: 'attached' });

  expect(
    await drawer.evaluate((element) => element.getBoundingClientRect().x)
  ).toBe(0);
  await expect(page.getByRole('link', { name: 'Stock Tokens' })).toBeVisible();
  await expect(opener).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Close menu' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(opener).toHaveAttribute('aria-expanded', 'false');
  await expect(opener).toBeFocused();
});
