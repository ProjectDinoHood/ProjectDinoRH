import { expect, test } from '@playwright/test';

test('shows the official Robinhood directory while economic actions fail closed before wallet connection', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/dashboard/records');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Stock Tokens' })
  ).toBeVisible();
  await expect(page.getByText('Official Robinhood feed').first()).toBeVisible();
  await expect(page.getByText(/· chain 4663/).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/RHSYN|chain 46630/i);

  await page.goto('/dashboard/disputes');
  await page.getByRole('button', { name: 'Start guided trade' }).click();
  await expect(
    page.getByRole('button', { name: 'Trading unavailable' })
  ).toBeDisabled();
  await expect(
    page.getByText('Market availability', { exact: true }).locator('..')
  ).toContainText('Unavailable');
  await expect(page.getByText('DEX quote API').locator('..')).toContainText(
    'Unavailable'
  );
});

test('rejects malformed receipt input before making a public request', async ({
  page
}) => {
  let receiptRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/receipts/')) {
      receiptRequests += 1;
    }
  });
  await page.goto('/dashboard/audit');
  await page.getByLabel('Transaction hash').fill('not-a-transaction-hash');
  await page.getByRole('button', { name: 'Inspect' }).click();
  await expect(
    page.getByRole('alert').getByText('Enter a valid EVM transaction hash.')
  ).toBeVisible();
  expect(receiptRequests).toBe(0);
});
