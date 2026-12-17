import {test, expect} from '../fixtures/boot';

test('Agent Hands reuses the saved key without adding it to the URL', async ({
  page,
}) => {
  const url = `${process.env.E2E_BASE_URL}/demos/agent_hands/index.html?debug=1#demo`;
  await page.route('**/keys.json', (route) => route.fulfill({status: 404}));
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({
      json: {
        status: 'completed',
        steps: [{type: 'model_output', content: [{type: 'text', text: '[]'}]}],
      },
    })
  );
  await page.goto(url);
  await page.locator('#keyInput').fill('fixture-only');
  await page.getByRole('button', {name: 'save and reload'}).click();
  await expect(page.getByRole('button', {name: 'Talk'})).toBeVisible();
  await expect(page).toHaveURL(url);
  await page.reload();
  await expect(page.getByRole('button', {name: 'Talk'})).toBeVisible();
  await expect(page).toHaveURL(url);
});
