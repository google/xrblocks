import {test, expect} from '../fixtures/boot';
import {installEmulatedHeadset} from '../drivers/webxr';
import type {} from '../../build/xrblocks.js';
import type {AgentWorld} from '../../build/addons/agenthands/index.js';
import type {XRDevice} from 'iwer';

test.use({
  userAgent: 'Mozilla/5.0 (Quest 3) OculusBrowser/40.0',
  launchOptions: async ({launchOptions}, use) => {
    await use({
      ...launchOptions,
      args: [
        ...(launchOptions.args ?? []),
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
      ],
    });
  },
});

test('Agent Hands keeps the scan-time target when the headset moves during a rescan', async ({
  page,
}) => {
  await installEmulatedHeadset(page);
  const scan = page.getByRole('button', {name: 'Scan', exact: true});
  let scans = 0;
  await page.route(
    'https://generativelanguage.googleapis.com/**',
    async (route) => {
      const {input} = route.request().postDataJSON();
      if (JSON.stringify(input).includes('"type":"image"')) scans++;
      let text = '[]';
      if (scans === 1) {
        // Request another scan while the first one is still in flight.
        // IWER's immersive canvas covers the page, so use the keyboard.
        await scan.press('Enter');
        await expect(page.locator('#status')).toContainText('scan queued');
      }
      if (scans === 2) {
        await page.evaluate(() => {
          const device = window.__xrDevice as XRDevice;
          device.position.x += 0.25;
        });
        await page.waitForFunction(
          () => window.xb!.core.camera.position.x > 0.2
        );
        text = JSON.stringify([
          {objectName: 'lamp', xmin: 550, xmax: 750, ymin: 350, ymax: 550},
        ]);
      }
      return route.fulfill({
        json: {
          status: 'completed',
          steps: [{type: 'model_output', content: [{type: 'text', text}]}],
        },
      });
    }
  );
  await page.goto(
    `${process.env.E2E_BASE_URL}/demos/agent_hands/index.html?key=fixture-only&debug=1`
  );
  await expect(scan).toBeVisible();
  expect(scans).toBe(0);
  await page.getByRole('button', {name: 'Enter XR', exact: true}).click();
  await expect.poll(() => scans).toBe(2);
  await expect(page.locator('#status')).toContainText('found 1');
  const {target, detected} = await page.evaluate(() => {
    const {agentHandsDemo} = window as Window & {
      agentHandsDemo?: {world: AgentWorld};
    };
    const detector = window.xb?.core.world?.objects;
    if (!agentHandsDemo || !detector) throw new Error('Agent Hands not ready');
    return {
      target: agentHandsDemo.world.pointFor('lamp')?.toArray(),
      detected: detector.get()[0].position.toArray(),
    };
  });
  expect(target).toEqual(detected);
});
