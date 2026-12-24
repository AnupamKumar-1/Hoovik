const { test, expect } = require('@playwright/test');

async function signUpAndIn(page) {
  const user = `u${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const password = 'E2e-Passw0rd!';
  await page.goto('/auth');
  await page.getByRole('tab', { name: 'Sign Up' }).click();
  await page.locator('#au-name').fill('E2E User');
  await page.locator('#au-email').fill(`${user}@example.com`);
  await page.locator('#au-username').fill(user);
  await page.locator('#au-password').fill(password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page.getByRole('tab', { name: 'Sign In' })).toHaveAttribute('aria-selected', 'true');
  await page.locator('#au-username').fill(user);
  await page.locator('#au-password').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/home/);
}

test('demo page loads @smoke', async ({ page }) => {
  await page.goto('/demo');
  await expect(page.getByRole('tab', { name: 'Meeting Q&A' })).toBeVisible();
});

test('host starts a meeting and a guest joins', async ({ page, browser }) => {
  await signUpAndIn(page);
  await page.locator('#hm-name').fill('Host');
  await page.getByRole('button', { name: 'Start Meeting' }).click();
  await expect(page).toHaveURL(/\/room\//);

  const context = await browser.newContext();
  const guest = await context.newPage();
  await signUpAndIn(guest);
  await guest.goto(page.url());

  await expect.poll(() => page.locator('video').count(), { timeout: 20_000 }).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'End meeting' }).click();
  await context.close();
});
