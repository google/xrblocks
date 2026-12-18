import {expect, test} from '../fixtures/boot';

test('browsing saved GNM faces in XR only changes the face on Load', async ({
  page,
  driver,
}) => {
  // Exercise the sample's real card and storage without downloading the head model.
  const initial = await page.evaluate(async () => {
    const root = '/samples/avatar_lab/gnm';
    const {GNMSpatialUI} = await import(`${root}/GNMSpatialUI.js`);
    const {saveLocalPreset, serializePreset} = await import(
      `${root}/GNMPresets.js`
    );
    const {Group} = await import('three');
    const {scene} = await import('xrblocks');
    const stage = new Group();
    stage.position.y = 1.6;
    scene.add(stage);
    const meta = {identityDim: 1, expressionDim: 1};
    const ui = new GNMSpatialUI({
      stage,
      model: {meta},
      applyPreset: (state: unknown) => (window.__e2e.objects.applied = state),
      _emitStatus: () => {},
    });
    ui.showPresets();
    const empty = ui.loadPreset.button.disabled;
    ui.hidePresets();
    for (const [index, name] of ['First', 'Second'].entries()) {
      const state = {
        identity: [index],
        expression: [1],
        rotations: [],
        translation: [],
      };
      const doc = serializePreset(state, meta, name);
      doc.savedAt = `2026-01-0${index + 1}`;
      saveLocalPreset(doc);
    }
    ui.showPresets();
    window.__e2e.objects.picker = ui.presetCard;
    window.__e2e.objects.name = ui.presetName;
    return {empty, name: ui.presetName.text, cards: stage.children.length};
  });
  expect(initial).toEqual({empty: true, name: 'Second', cards: 1});

  async function click(label: string) {
    await page.evaluate(async (label) => {
      const {Object3D} = await import('three');
      const {picker} = window.__e2e.objects;
      const card = picker as import('three').Object3D;
      const button = card.getObjectByProperty('label', label);
      if (!button) throw new Error(`Missing preset button: ${label}`);
      const target = new Object3D();
      button.getWorldPosition(target.position);
      window.__e2e.objects.target = target;
    }, label);
    await driver.pointTo('rightHand', 'target');
    await driver.select('rightHand', true);
    await driver.select('rightHand', false);
  }

  await click('Next');
  const selection = await page.evaluate(() => {
    const {name, applied} = window.__e2e.objects;
    return {name: (name as {text: string}).text, applied};
  });
  expect(selection.name).toBe('First');
  expect(selection.applied).toBeUndefined();
  await click('Load');
  expect(await page.evaluate(() => window.__e2e.objects.applied)).toEqual({
    identity: [0],
    expression: [1],
    rotations: [],
    translation: [],
  });
});
