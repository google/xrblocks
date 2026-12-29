import {test, expect} from '../fixtures/boot';

test.beforeEach(async ({page}) => {
  await page.route('**/keys.json', (route) => route.fulfill({status: 404}));
  await page.route('https://generativelanguage.googleapis.com/**', (route) =>
    route.fulfill({
      json: {
        status: 'completed',
        steps: [{type: 'model_output', content: [{type: 'text', text: '[]'}]}],
      },
    })
  );
});

test.describe('Agent Hands with blocked storage', () => {
  test.beforeEach(async ({page}) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage blocked', 'SecurityError');
        },
      });
    });
  });

  test('plays the scripted demo without a key', async ({page}) => {
    await page.goto(`${process.env.E2E_BASE_URL}/demos/agent_hands/index.html`);
    await expect(page.locator('#status')).toHaveText(/^agent: "/);
    await expect(page.locator('#keyOverlay')).toBeHidden();
  });

  test('can still use a key from keys.json', async ({page}) => {
    await page.route('**/keys.json', (route) =>
      route.fulfill({json: {key: 'fixture-only'}})
    );
    const url = `${process.env.E2E_BASE_URL}/demos/agent_hands/index.html`;
    await page.goto(url);
    await expect(page.getByRole('button', {name: 'Talk'})).toBeVisible();
    await expect(page).toHaveURL(url);
  });
});

test('Agent Hands reuses the saved key without adding it to the URL', async ({
  page,
}) => {
  const url = `${process.env.E2E_BASE_URL}/demos/agent_hands/index.html?debug=1#demo`;
  await page.goto(url);
  await page.locator('#keyInput').fill('fixture-only');
  await page.getByRole('button', {name: 'save and reload'}).click();
  await expect(page.getByRole('button', {name: 'Talk'})).toBeVisible();
  await expect(page).toHaveURL(url);
  await page.reload();
  await expect(page.getByRole('button', {name: 'Talk'})).toBeVisible();
  await expect(page).toHaveURL(url);
});
