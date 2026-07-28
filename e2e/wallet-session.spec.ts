import { expect, test, type Page } from '@playwright/test';

const walletAddress = `0x${'7'.repeat(40)}`;
const contractAddress = `0x${'3'.repeat(40)}`;
const bytes32 = (character: string) => `0x${character.repeat(64)}`;

async function installFakeProvider(page: Page, rejectConnect = false) {
  await page.addInitScript(
    ({ address, reject }) => {
      const listeners = new Map<string, Set<(...values: unknown[]) => void>>();
      const methods: string[] = [];
      Object.assign(window, {
        __dinoWalletMethods: methods,
        ethereum: {
          request({ method }: { method: string }) {
            methods.push(method);
            if (method === 'eth_accounts') return Promise.resolve([]);
            if (method === 'eth_chainId') return Promise.resolve('0xb626');
            if (method === 'eth_requestAccounts') {
              if (reject) {
                return Promise.reject(
                  Object.assign(new Error('Wallet connection rejected'), {
                    code: 4001
                  })
                );
              }
              return Promise.resolve([address]);
            }
            return Promise.reject(new Error(`Unexpected method: ${method}`));
          },
          on(event: string, listener: (...values: unknown[]) => void) {
            const current = listeners.get(event) ?? new Set();
            current.add(listener);
            listeners.set(event, current);
          },
          removeListener(
            event: string,
            listener: (...values: unknown[]) => void
          ) {
            listeners.get(event)?.delete(listener);
          }
        }
      });
    },
    { address: walletAddress, reject: rejectConnect }
  );
}

async function installDelayedProvider(page: Page) {
  await page.addInitScript(
    ({ address }) => {
      let resolveConnection:
        ((accounts: readonly string[]) => void) | undefined;
      Object.assign(window, {
        __resolveDinoWalletConnection: () => resolveConnection?.([address]),
        ethereum: {
          request({ method }: { method: string }) {
            if (method === 'eth_accounts') return Promise.resolve([]);
            if (method === 'eth_chainId') return Promise.resolve('0xb626');
            if (method === 'eth_requestAccounts') {
              return new Promise<readonly string[]>((resolve) => {
                resolveConnection = resolve;
              });
            }
            return Promise.reject(new Error(`Unexpected method: ${method}`));
          }
        }
      });
    },
    { address: walletAddress }
  );
}

async function routeWalletData(page: Page) {
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/directory/assets') {
      await route.fulfill({
        json: {
          items: [
            {
              observationId: 'directory-observation:asset-a:100',
              environment: 'testnet',
              chainId: 46630,
              registryId: 'registry:synthetic:1',
              registryEntryId: 'registry-entry:asset-a',
              assetId: 'asset:a',
              contractAddress,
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
            }
          ],
          asOf: '2026-07-21T12:00:00.000Z'
        }
      });
      return;
    }
    if (url.pathname === '/api/directory/holdings') {
      const body = JSON.parse(request.postData() ?? 'null') as unknown;
      expect(body).toEqual({
        address: walletAddress,
        chainId: 46630,
        blockNumber: '100',
        targets: [
          {
            assetId: 'asset:a',
            symbol: 'SST',
            contractAddress
          }
        ]
      });
      await route.fulfill({
        json: {
          providerId: 'provider:synthetic:a',
          chainId: 46630,
          blockNumber: '100',
          blockHash: bytes32('2'),
          checkedAt: '2026-07-21T12:00:00.000Z',
          assets: [
            {
              assetId: 'asset:a',
              symbol: 'SST',
              contractAddress,
              balance: '2500000000000000000',
              decimals: 18
            }
          ]
        }
      });
      return;
    }
    await route.fulfill({ status: 503, json: { error: 'unavailable' } });
  });
}

test('connects only after a click and never invokes a signing or send method', async ({
  page
}) => {
  await installFakeProvider(page);
  await routeWalletData(page);
  await page.goto('/dashboard/verify');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Portfolio' })
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { __dinoWalletMethods: string[] }
      ).__dinoWalletMethods.slice()
    )
  ).toEqual(expect.arrayContaining(['eth_accounts', 'eth_chainId']));

  await page.getByRole('button', { name: 'Connect injected wallet' }).click();
  await expect(page.getByText(walletAddress)).toBeVisible();
  await expect(page.getByText('2.5', { exact: true })).toBeVisible();

  const methods = await page.evaluate(
    () =>
      (window as unknown as { __dinoWalletMethods: string[] })
        .__dinoWalletMethods
  );
  expect(methods).toContain('eth_requestAccounts');
  expect(
    methods.filter((method) =>
      /sign|sendTransaction|switchEthereumChain|addEthereumChain|private|key/i.test(
        method
      )
    )
  ).toEqual([]);
});

test('opens the wallet dialog while the injected wallet request is pending', async ({
  page
}) => {
  await installDelayedProvider(page);
  await routeWalletData(page);
  await page.goto('/dashboard/disputes');

  await page.getByRole('button', { name: 'Connect wallet' }).click();

  await expect(
    page.getByRole('heading', { name: 'Connect wallet' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Injected wallet connecting…' })
  ).toBeDisabled();

  await page.evaluate(() => {
    (
      window as unknown as {
        __resolveDinoWalletConnection: () => void;
      }
    ).__resolveDinoWalletConnection();
  });
  await expect(
    page.getByRole('heading', { name: 'Wallet connected' })
  ).toBeVisible();
});

test('shows a safe rejection and sends no economic action', async ({
  page
}) => {
  await installFakeProvider(page, true);
  await routeWalletData(page);
  const economicRequests: string[] = [];
  page.on('request', (request) => {
    if (/eligibility|economic|quote|plan|prepare/i.test(request.url())) {
      economicRequests.push(request.url());
    }
  });
  await page.goto('/dashboard/verify');
  await page.getByRole('button', { name: 'Connect injected wallet' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Wallet connection was declined.'
  );
  expect(economicRequests).toEqual([]);

  await page.goto('/dashboard/disputes');
  await expect(
    page.getByRole('button', { name: 'No approved liquidity pool' })
  ).toBeDisabled();
  expect(economicRequests).toEqual([]);
});
