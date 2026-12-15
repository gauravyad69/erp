import { expect, test } from '@playwright/test';

test('login -> create invoice -> record receipt -> invoice paid', async ({ page }) => {
  // Login (labels/placeholders from src/pages/LoginPage.tsx: Email, Password, "Sign in").
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('admin@acme.test');
  await page.getByLabel('Password', { exact: true }).fill('Admin123!');
  await page.getByRole('button', { name: 'Sign in' }).click();

  // Dashboard after login shows the trial balance heading (DashboardPage.tsx).
  await expect(page.getByRole('heading', { name: 'Trial balance' })).toBeVisible();

  // Create invoice (nav entries are buttons in App.tsx).
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();

  // Snapshot existing invoice numbers so the row created below can be pinpointed
  // even on a retry or a rerun against a dev DB that already has Walk-in invoices.
  await expect(page.locator('table tbody tr').first()).toBeVisible();
  const existingNumbers = new Set(
    await page
      .locator('table tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => row.querySelector('td')?.textContent?.trim() ?? ''),
      ),
  );

  await page.getByLabel('Customer', { exact: true }).fill('Walk-in Customer');
  await page.getByLabel('Currency', { exact: true }).fill('USD');
  await page.getByLabel('Description', { exact: true }).fill('Widgets');
  await page.getByLabel('Quantity', { exact: true }).fill('1');
  await page.getByLabel('Unit price', { exact: true }).fill('100.00');
  await page.getByLabel('Account code', { exact: true }).fill('4000');

  await page.getByRole('button', { name: 'Create invoice', exact: true }).click();
  await expect(page.getByText('Invoice created.')).toBeVisible();

  let invoiceNumber = '';
  await expect
    .poll(
      async () => {
        const numbers = await page
          .locator('table tbody tr')
          .evaluateAll((rows) =>
            rows.map((row) => row.querySelector('td')?.textContent?.trim() ?? ''),
          );
        invoiceNumber =
          numbers.find(
            (number) => number !== '' && number !== 'No invoices yet.' && !existingNumbers.has(number),
          ) ?? '';
        return invoiceNumber;
      },
      { timeout: 15_000 },
    )
    .not.toBe('');

  const invoiceRow = page.locator('table tbody tr', { hasText: invoiceNumber }).first();
  await expect(invoiceRow).toContainText('Walk-in Customer');
  await expect(invoiceRow).toContainText('100.00');

  // Record a receipt against that invoice (PaymentsPage defaults: receipt, account 1010).
  await page.getByRole('button', { name: 'Payments', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Payments', exact: true })).toBeVisible();
  // The Direction <label> wraps the <select>, so getByLabel exact would match against
  // the option text too; the combobox accessible name is exactly "Direction".
  await expect(page.getByRole('combobox', { name: 'Direction', exact: true })).toHaveValue('receipt');
  await expect(page.getByLabel('Cash/bank account code', { exact: true })).toHaveValue('1010');

  const docRow = page.locator('div.form-row').filter({ hasText: invoiceNumber });
  await expect(docRow).toBeVisible({ timeout: 15_000 });
  await expect(docRow).toContainText('remaining 100.00');
  await docRow.getByRole('checkbox').check();

  await page.getByRole('button', { name: 'Record payment', exact: true }).click();
  await expect(page.getByText('Payment recorded.')).toBeVisible();

  // Back on Invoices, that invoice now shows as paid.
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Invoices', exact: true })).toBeVisible();
  const paidRow = page.locator('table tbody tr', { hasText: invoiceNumber }).first();
  await expect(paidRow).toContainText('100.00');
  await expect(paidRow.locator('td').last()).toHaveText('paid');
});
