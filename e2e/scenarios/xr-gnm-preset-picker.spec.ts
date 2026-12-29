import {expect, test} from '../fixtures/boot';

test('GNM rejects non-numeric and non-finite face parameters', async () => {
  const root = '../../samples/avatar_lab/gnm';
  const {parsePreset, serializePreset} = await import(`${root}/GNMPresets.js`);
  const meta = {identityDim: 1, expressionDim: 1};
  const state = {
    identity: [0],
    expression: [1],
    rotations: [0, 0, 0],
    translation: [0, 0, 0],
  };
  for (const field of Object.keys(state)) {
    for (const value of ['1', null, false, NaN, Infinity, -Infinity, 1e100]) {
      const doc = serializePreset(state, meta, 'Invalid');
      doc.params[field][0] = value;
      expect(
        () => parsePreset(doc, meta),
        `${field}: ${typeof value} ${value}`
      ).toThrow(/finite numbers/);
    }
  }
});

test('browsing saved GNM faces in XR only changes the face on Load', async ({
  page,
  driver,
}) => {
  // Use the scene's XR hooks and a one-vertex model without downloading assets.
  const initial = await page.evaluate(async () => {
    const root = '/samples/avatar_lab/gnm';
    const {GNMHeadModel} = await import(`${root}/GNMModel.js`);
    const {GNMScene} = await import(`${root}/GNMScene.js`);
    const {GNMSpatialUI} = await import(`${root}/GNMSpatialUI.js`);
    const {saveLocalPreset, serializePreset} = await import(
      `${root}/GNMPresets.js`
    );
    const {Group, Object3D} = await import('three');
    const {scene} = await import('xrblocks');
    const stage = new Group();
    stage.position.y = 1.6;
    scene.add(stage);
    const meta = {
      identityDim: 1,
      expressionDim: 1,
      componentNames: [],
      numVertices: 1,
      numJoints: 1,
    };
    const model = new GNMHeadModel(meta, {
      identity_basis: new Int8Array([1, 0, 0]),
      expression_basis: new Int8Array([0, 1, 0]),
      identity_scales: [1],
      expression_scales: [1],
    });
    const head = new GNMScene(model);
    head.stage = stage;
    const ui = new GNMSpatialUI(head);
    head.spatialUI = ui;
    const state = head.capturePreset();
    const face = serializePreset(state, meta, 'Broken');
    localStorage.setItem(
      'gnm.presets.v1',
      JSON.stringify({
        missing: null,
        Broken: {...face, savedAt: 123},
        invalid: {...face, name: 42},
        mismatch: face,
      })
    );
    head.onXRSessionStarted();
    const empty = [ui.previousPreset, ui.loadPreset, ui.nextPreset].every(
      (action) => action.button.disabled
    );
    head.onXRSessionEnded();
    const hidden = !ui.presetCard.visible;
    for (const [index, name] of ['First', 'Second', 'Incompatible'].entries()) {
      const doc = serializePreset(
        {...state, identity: [index + 1]},
        meta,
        name
      );
      if (name === 'Incompatible') doc.params.expression.push(0);
      doc.savedAt = `2026-01-0${index + 1}`;
      saveLocalPreset(doc);
    }
    head.onXRSessionStarted();
    window.__e2e.objects.picker = ui.presetCard;
    window.__e2e.objects.target = new Object3D();
    window.__e2e.objects.selection = () => {
      // Finish the blend that the full sample advances in its update loop.
      model.setIdentityBlend(1);
      return {
        name: ui.presetName.text,
        identity: head.capturePreset().identity,
      };
    };
    head.onStatus = (text: string) => (window.__e2e.objects.status = text);
    return {
      empty,
      hidden,
      visible: ui.presetCard.visible,
      name: ui.presetName.text,
      cards: stage.children.length,
    };
  });
  expect(initial).toEqual({
    empty: true,
    hidden: true,
    visible: true,
    name: 'Incompatible',
    cards: 1,
  });

  async function click(label: string) {
    // Before layout, every button reports the card's center.
    await page.waitForFunction((label) => {
      const {picker, target} = window.__e2e.objects as Record<
        string,
        import('three').Object3D
      >;
      const button = picker.getObjectByProperty('label', label);
      if (!button) throw new Error(`Missing preset button: ${label}`);
      button.getWorldPosition(target.position);
      const center = picker.getWorldPosition(picker.position.clone());
      return !target.position.equals(center);
    }, label);
    await driver.pointTo('rightHand', 'target');
    await driver.select('rightHand', true);
    await driver.select('rightHand', false);
  }

  const selection = () =>
    page.evaluate(() => (window.__e2e.objects.selection as () => unknown)());
  await click('Load');
  expect(await page.evaluate(() => window.__e2e.objects.status)).toContain(
    'Expression dimension 2 does not match'
  );
  expect(await selection()).toEqual({name: 'Incompatible', identity: [0]});
  await click('Next');
  expect(await selection()).toEqual({name: 'Second', identity: [0]});
  await click('Previous');
  expect(await selection()).toEqual({name: 'Incompatible', identity: [0]});
  await click('Next');
  await click('Load');
  expect(await selection()).toEqual({name: 'Second', identity: [2]});
});
