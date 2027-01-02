import {expect, test} from '@playwright/test';
import type {XRDevice} from 'iwer';
import type {} from '../../build/xrblocks.js';
import {installEmulatedHeadset} from '../drivers/webxr';

test('Paint resizes the pivot from its current scale on each squeeze', async ({
  page,
}) => {
  await installEmulatedHeadset(page);
  await page.goto(
    `${process.env.E2E_BASE_URL}/samples/advanced/paint/index.html?debug=1`
  );
  await page.evaluate(async () => {
    await window.xbReady;
    // Start at a height different from the pivot's scale.
    (window.__xrDevice as XRDevice).controllers.right!.position.y = 1.25;
    window.xb!.core.webXRSessionManager!.startSession();
  });
  await page.waitForFunction(
    () => window.xb!.input.rightController?.position.y === 1.25
  );

  const result = await page.evaluate(async () => {
    const {core, input, user, ScriptsManagerEventType} = window.xb!;
    const errors: string[] = [];
    core.scriptsManager.addEventListener(
      ScriptsManagerEventType.EXCEPTION,
      (e) => errors.push(e.error.message)
    );
    const right = (window.__xrDevice as XRDevice).controllers.right!;
    const id = input.rightController!.userData.id;
    const pivot = user.getPivot(id)!;
    const squeeze = async (pressed: boolean) => {
      right.updateButtonValue('squeeze', Number(pressed));
      do {
        await core.waitFrame.waitFrame();
      } while (user.isSqueezing(id) !== pressed);
      return pivot.scale.x;
    };

    const initial = pivot.scale.x;
    const held = await squeeze(true);
    right.position.y += 0.125;
    await core.waitFrame.waitFrame();
    const lifted = pivot.scale.toArray();
    await squeeze(false);
    // Moving a released controller must not affect the next squeeze.
    right.position.y -= 0.125;
    await core.waitFrame.waitFrame();
    const regripped = await squeeze(true);
    await squeeze(false);
    return {errors, initial, held, lifted, regripped};
  });

  expect(result.errors).toEqual([]);
  expect(result.held).toBeCloseTo(result.initial);
  const [x, y, z] = result.lifted;
  expect(x).toBeGreaterThan(result.initial);
  expect(y).toBeCloseTo(x);
  expect(z).toBeCloseTo(x);
  expect(result.regripped).toBeCloseTo(x);
});
