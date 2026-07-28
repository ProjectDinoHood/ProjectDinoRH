import { expect, test, type Page } from '@playwright/test';

const walletAddress = `0x${'7'.repeat(40)}`;
const transactionHash = `0x${'a'.repeat(64)}`;
const blockNumber = 16_894_451n;
const blockHash = `0x${'d'.repeat(64)}`;
const approvedRouter = '0xCaf681a66D020601342297493863E78C959E5cb2';
const approvedUsdG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168';

async function installWallet(page: Page) {
  await page.addInitScript(
    ({ address, hash, referenceHash, referenceNumber }) => {
      const sent: unknown[] = [];
      let connected = false;
      Object.assign(window, {
        __dinoSentTransactions: sent,
        ethereum: {
          request({
            method,
            params
          }: {
            method: string;
            params?: readonly unknown[];
          }) {
            if (method === 'eth_accounts')
              return Promise.resolve(connected ? [address] : []);
            if (method === 'eth_chainId') return Promise.resolve('0x1237');
            if (method === 'eth_requestAccounts') {
              connected = true;
              return Promise.resolve([address]);
            }
            if (method === 'eth_getBlockByNumber') {
              return Promise.resolve({
                number: referenceNumber,
                hash: referenceHash,
                baseFeePerGas: '0x3b9aca00'
              });
            }
            if (method === 'eth_maxPriorityFeePerGas') {
              return Promise.reject(
                Object.assign(
                  new Error(
                    'The method "eth_maxPriorityFeePerGas" does not exist / is not available.'
                  ),
                  { code: -32601 }
                )
              );
            }
            if (method === 'eth_gasPrice') return Promise.resolve('0x9502f900');
            if (method === 'eth_estimateGas') return Promise.resolve('0x30d40');
            if (method === 'eth_getBalance')
              return Promise.resolve('0xde0b6b3a7640000');
            if (method === 'eth_sendTransaction') {
              sent.push(params?.[0]);
              return Promise.resolve(hash);
            }
            return Promise.reject(
              new Error(`Unexpected wallet method: ${method}`)
            );
          },
          on() {},
          removeListener() {}
        }
      });
    },
    {
      address: walletAddress,
      hash: transactionHash,
      referenceHash: blockHash,
      referenceNumber: `0x${blockNumber.toString(16)}`
    }
  );
}

test('runs approved AAPL/USDG from wallet connection through final receipt', async ({
  page
}) => {
  await installWallet(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dashboard/disputes');

  const directoryResponse = await page.request.get(
    '/api/directory/assets?limit=25&query=AAPL'
  );
  expect(directoryResponse.ok()).toBe(true);
  const directory = (await directoryResponse.json()) as {
    items: Array<{ sourceIds: string[] }>;
  };
  expect(directory.items[0]?.sourceIds).toEqual([
    'source:robinhood-official-feed',
    'source:rpc-provider-primary'
  ]);

  await page.getByRole('button', { name: 'Connect wallet' }).click();
  await expect(
    page.getByRole('heading', { name: 'Wallet connected' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Start guided trade' }).click();
  await expect(page.getByRole('dialog', { name: 'Buy AAPL' })).toBeVisible();

  await expect(page.getByLabel('You receive')).toContainText('AAPL');
  await expect(page.getByLabel('You receive')).toContainText('Apple');
  await page.getByLabel('You pay').fill('1');
  await page.getByRole('button', { name: 'Get on-chain quote' }).click();
  await expect(
    page.getByText('on-chain DEX', { exact: true }).first()
  ).toBeVisible();
  await expect(page.getByText('0.0030547051… AAPL').first()).toBeVisible();
  await expect(page.getByText('0.01 USDG')).toBeVisible();

  await page.getByRole('button', { name: 'Check exact obligation' }).click();
  await page.waitForTimeout(1_500);
  await page.getByRole('button', { name: 'Prepare transaction' }).click();
  await page.getByRole('button', { name: 'Estimate network fee' }).click();
  await expect(
    page.getByText(
      /Allows the approved on-chain DEX router to spend exactly 1 USDG/
    )
  ).toBeVisible();
  await expect(page.getByText('1 of 2 · Token approval')).toBeVisible();
  await page
    .getByRole('button', { name: 'I reviewed this transaction' })
    .click();
  await page.getByRole('button', { name: 'Send in wallet' }).click();

  await expect(
    page.getByRole('button', { name: 'I reviewed this transaction' })
  ).toBeVisible();
  await expect(
    page.getByText(/Swaps exactly 1 USDG for at least 0.0030394315… AAPL/)
  ).toBeVisible();
  await expect(page.getByText('2 of 2 · Swap')).toBeVisible();
  await page
    .getByRole('button', { name: 'I reviewed this transaction' })
    .click();
  await page.getByRole('button', { name: 'Send in wallet' }).click();

  await expect(
    page.getByRole('button', { name: 'Transaction final' })
  ).toBeDisabled();
  await expect(page.getByText('Transaction finalized')).toBeVisible();
  await expect(
    page.getByRole('link', { name: /View 0xaaaa…aaaa on explorer/ })
  ).toHaveAttribute(
    'href',
    `https://robinhoodchain.blockscout.com/tx/${transactionHash}`
  );

  const sent = await page.evaluate(
    () =>
      (
        window as unknown as {
          __dinoSentTransactions: Array<Record<string, string>>;
        }
      ).__dinoSentTransactions
  );
  expect(sent).toHaveLength(2);
  expect(sent[0]).toEqual(
    expect.objectContaining({
      from: walletAddress,
      to: approvedUsdG,
      value: '0x0'
    })
  );
  const expectedApproval = `0x095ea7b3${approvedRouter
    .slice(2)
    .toLowerCase()
    .padStart(64, '0')}${1_000_000n.toString(16).padStart(64, '0')}`;
  expect(sent[0]!.data.toLowerCase()).toBe(expectedApproval);
  expect(sent[1]).toEqual(
    expect.objectContaining({
      from: walletAddress,
      to: approvedRouter,
      value: '0x0'
    })
  );
  expect(sent[1]!.data.slice(0, 10)).toBe('0x5ae401dc');
});
