import { expect, test, type Page } from '@playwright/test';

const walletAddress = `0x${'7'.repeat(40)}`;
const transactionHash = `0x${'a'.repeat(64)}`;
const blockHash = `0x${'d'.repeat(64)}`;

async function installEconomicWallet(
  page: Page,
  options: Readonly<{
    chainId?: string;
    rejectTransaction?: boolean;
  }> = {}
) {
  await page.addInitScript(
    ({ address, hash, referenceHash, chainId, rejectTransaction }) => {
      const listeners = new Map<string, Set<(...values: unknown[]) => void>>();
      const methods: string[] = [];
      const sent: unknown[] = [];
      const copiedValues: string[] = [];
      let connected = false;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText(value: string) {
            copiedValues.push(value);
            return Promise.resolve();
          }
        }
      });
      Object.assign(window, {
        __dinoCopiedValues: copiedValues,
        __dinoWalletMethods: methods,
        __dinoSentTransactions: sent,
        ethereum: {
          request({
            method,
            params
          }: {
            method: string;
            params?: readonly unknown[];
          }) {
            methods.push(method);
            if (method === 'eth_accounts') {
              return Promise.resolve(connected ? [address] : []);
            }
            if (method === 'eth_chainId') return Promise.resolve(chainId);
            if (method === 'eth_requestAccounts') {
              connected = true;
              return Promise.resolve([address]);
            }
            if (method === 'eth_getBlockByNumber') {
              return Promise.resolve({
                number: '0x64',
                hash: referenceHash,
                baseFeePerGas: '0x3b9aca00'
              });
            }
            if (method === 'eth_maxPriorityFeePerGas') {
              return Promise.resolve('0x59682f00');
            }
            if (method === 'eth_estimateGas') return Promise.resolve('0x5208');
            if (method === 'eth_getBalance') {
              return Promise.resolve('0xde0b6b3a7640000');
            }
            if (method === 'eth_sendTransaction') {
              sent.push(params?.[0]);
              if (rejectTransaction) {
                const error = new Error('User rejected the request.');
                Object.assign(error, { code: 4001 });
                return Promise.reject(error);
              }
              return Promise.resolve(hash);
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
    {
      address: walletAddress,
      hash: transactionHash,
      referenceHash: blockHash,
      chainId: options.chainId ?? '0xb626',
      rejectTransaction: options.rejectTransaction ?? false
    }
  );
}

async function prepareReviewedTrade(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dashboard/disputes');

  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await expect(
    page.getByRole('heading', { name: 'Wallet connected' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Start guided trade' }).click();
  await expect(page.getByRole('dialog', { name: 'Buy RHSYN' })).toBeVisible();
  const progress = page.getByRole('list', { name: 'Trade progress' });
  await expect(progress.getByRole('listitem').nth(0)).toHaveAttribute(
    'aria-current',
    'step'
  );
  const scrollRegion = page.getByTestId('trade-dialog-scroll-region');
  await expect(scrollRegion).toHaveCSS('overflow-y', 'auto');
  const scrollMetrics = await scrollRegion.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight
  }));
  expect(scrollMetrics.scrollHeight).toBeGreaterThan(
    scrollMetrics.clientHeight
  );
  await scrollRegion.evaluate((element) => {
    element.scrollTo({ top: element.scrollHeight });
  });
  await expect
    .poll(() => scrollRegion.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await scrollRegion.evaluate((element) => {
    element.scrollTo({ top: 0 });
  });

  await expect(page.getByLabel('You receive')).toContainText('RHSYN');
  await page.getByLabel('You receive').click();
  await expect(page.getByRole('listbox')).toBeVisible();
  await expect(page.getByRole('option', { name: /RHSYN/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('You pay').fill('1000');
  await expect(page.getByLabel('Slippage tolerance')).toHaveValue('50');
  await expect(page.getByLabel('Transaction deadline (minutes)')).toHaveValue(
    '10'
  );
  await page.getByRole('button', { name: 'Get on-chain quote' }).click();
  await expect(
    page.getByText('on-chain DEX', { exact: true }).first()
  ).toBeVisible();
  await expect(progress.getByRole('listitem').nth(2)).toHaveAttribute(
    'aria-current',
    'step'
  );
  await expect(page.getByText(/best price/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(
    page.getByRole('button', { name: 'Resume guided trade' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Resume guided trade' }).click();
  await expect(progress.getByRole('listitem').nth(2)).toHaveAttribute(
    'aria-current',
    'step'
  );

  await page.getByRole('button', { name: 'Check exact obligation' }).click();
  await expect(
    page.getByRole('button', { name: 'Prepare transaction' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Prepare transaction' }).click();
  await expect(
    page.getByRole('button', { name: 'Estimate network fee' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Estimate network fee' }).click();

  await expect(page.getByText('Review before opening MetaMask')).toBeVisible();
  await expect(progress.getByRole('listitem').nth(3)).toHaveAttribute(
    'aria-current',
    'step'
  );
  await expect(page.getByText('0 ETH', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Your wallet · 0x7777…7777', { exact: true })
  ).toHaveCount(2);
  await expect(page.getByText(walletAddress, { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Copy From address' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy Contract address' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Copy Recipient address' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Copy From address' }).click();
  await expect(
    page.getByRole('button', { name: 'Copy From address' })
  ).toContainText('Copied');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __dinoCopiedValues: string[];
            }
          ).__dinoCopiedValues
      )
    )
    .toEqual([walletAddress]);
  await page
    .getByRole('button', { name: 'I reviewed this transaction' })
    .click();
}

test('completes approval then swap through two exact wallet sends', async ({
  page
}) => {
  test.setTimeout(60_000);
  await installEconomicWallet(page);
  const economicPaths: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/eligibility|economic|receipts/.test(path)) economicPaths.push(path);
  });
  await prepareReviewedTrade(page);
  await page.getByRole('button', { name: 'Send in wallet' }).click();

  await expect(
    page.getByRole('heading', {
      name: 'Transaction Finalized · Token Approval'
    })
  ).toBeVisible();
  await expect(page.getByText('2 of 2 · Swap', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'I reviewed this transaction' })
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'I reviewed this transaction' })
    .click();
  await page.getByRole('button', { name: 'Send in wallet' }).click();

  await expect(
    page.getByRole('button', { name: 'Transaction final' })
  ).toBeDisabled();
  await expect(
    page
      .getByRole('list', { name: 'Trade progress' })
      .getByRole('listitem')
      .nth(4)
  ).toHaveAttribute('aria-current', 'step');
  await expect(
    page.getByRole('heading', { name: 'Transaction Finalized · Swap' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: /view .* on explorer/i })
  ).toHaveAttribute(
    'href',
    `https://robinhoodchain.blockscout.com/tx/${transactionHash}`
  );

  const walletTrace = await page.evaluate(() => ({
    methods: (window as unknown as { __dinoWalletMethods: string[] })
      .__dinoWalletMethods,
    sent: (window as unknown as { __dinoSentTransactions: unknown[] })
      .__dinoSentTransactions
  }));
  expect(
    walletTrace.methods.filter((method) => method === 'eth_sendTransaction')
  ).toHaveLength(2);
  expect(
    walletTrace.methods.filter((method) =>
      /personal_sign|signTypedData|switchEthereumChain|addEthereumChain/i.test(
        method
      )
    )
  ).toEqual([]);
  expect(walletTrace.sent).toEqual([
    expect.objectContaining({ from: walletAddress, value: '0x0' }),
    expect.objectContaining({ from: walletAddress, value: '0x0' })
  ]);
  expect(economicPaths).toEqual(
    expect.arrayContaining([
      '/api/eligibility/handoffs',
      '/api/economic/quotes',
      '/api/economic/actions/preflight',
      '/api/economic/transactions/prepare',
      `/api/receipts/${transactionHash}`
    ])
  );
  expect(
    economicPaths.filter((path) =>
      /(^|\/)(authorization|signer|stake|wrap|fee)(\/|$)/.test(path)
    )
  ).toEqual([]);
});

test('blocks the economic flow on the wrong chain without requesting a network switch', async ({
  page
}) => {
  await installEconomicWallet(page, { chainId: '0x1' });
  const economicPaths: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/eligibility|economic|receipts/.test(path)) economicPaths.push(path);
  });

  await page.goto('/dashboard/disputes');
  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await expect(
    page.getByRole('heading', { name: 'Wallet connected' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Start guided trade' }).click();

  await expect(
    page.getByRole('button', { name: 'Switch network in your wallet' })
  ).toBeDisabled();
  await expect(page.getByLabel('You pay')).toBeDisabled();
  await expect(page.getByLabel('You receive')).toBeDisabled();
  expect(economicPaths).toEqual([]);
  const methods = await page.evaluate(
    () =>
      (window as unknown as { __dinoWalletMethods: string[] })
        .__dinoWalletMethods
  );
  expect(
    methods.filter((method) =>
      /switchEthereumChain|addEthereumChain/i.test(method)
    )
  ).toEqual([]);
});

test('stops after one rejected wallet submission without retrying', async ({
  page
}) => {
  test.setTimeout(60_000);
  await installEconomicWallet(page, { rejectTransaction: true });
  await prepareReviewedTrade(page);

  await page.getByRole('button', { name: 'Send in wallet' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Transaction submission was declined.'
  );
  await expect(
    page.getByRole('button', { name: 'Enter trade details' })
  ).toBeDisabled();

  const walletTrace = await page.evaluate(() => ({
    methods: (window as unknown as { __dinoWalletMethods: string[] })
      .__dinoWalletMethods,
    sent: (window as unknown as { __dinoSentTransactions: unknown[] })
      .__dinoSentTransactions
  }));
  expect(
    walletTrace.methods.filter((method) => method === 'eth_sendTransaction')
  ).toHaveLength(1);
  expect(walletTrace.sent).toHaveLength(1);
});
