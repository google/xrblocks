import {expect, it} from 'vitest';
import {DEFAULT_ENVIRONMENTS} from '../DefaultManifests';
import {
  loadSimulatorSceneManifest,
  parseSimulatorSceneManifest,
} from './SimulatorEnvironmentManifest';

it('resolves scene resources relative to the manifest and preserves absolute URLs', () => {
  const manifest = parseSimulatorSceneManifest(
    {
      scenePath: 'day.glb',
      scenePlanesPath: '../planes.json',
      lighting: {
        kind: 'dayNight',
        nightScenePath: 'https://assets.example.com/night.glb',
        pairing: 'bake-crossfade-v1',
      },
    },
    'https://example.com/envs/loft/manifest.json'
  );
  expect(manifest.scenePath).toBe('https://example.com/envs/loft/day.glb');
  expect(manifest.scenePlanesPath).toBe('https://example.com/envs/planes.json');
  expect(manifest.lighting?.nightScenePath).toBe(
    'https://assets.example.com/night.glb'
  );
});

it('rejects lighting without a usable night scene', () => {
  expect(() =>
    parseSimulatorSceneManifest(
      {lighting: {kind: 'dayNight', pairing: 'bake-crossfade-v1'}},
      'https://example.com/manifest.json'
    )
  ).toThrow(/nightScenePath/);
});

it('parses valid initialCameraPose and rejects unknown keys or zero quaternions', () => {
  const manifest = parseSimulatorSceneManifest(
    {
      initialCameraPose: {
        position: [0.5, 1.2, -0.25],
        quaternion: [0, 0.7071, 0, 0.7071],
      },
    },
    'https://example.com/manifest.json'
  );
  expect(manifest.initialCameraPose).toEqual({
    position: [0.5, 1.2, -0.25],
    quaternion: [0, 0.7071, 0, 0.7071],
  });

  expect(() =>
    parseSimulatorSceneManifest(
      {initialCameraPose: {position: [0, 1.2, 0], extra: true}},
      'https://example.com/manifest.json'
    )
  ).toThrow(/unknown field 'extra'/);

  expect(() =>
    parseSimulatorSceneManifest(
      {initialCameraPose: {quaternion: [0, 0, 0, 0]}},
      'https://example.com/manifest.json'
    )
  ).toThrow(/non-zero quaternion/);
});

it('aligns all default simulator environments to y = 0 with a 1.2m initialCameraPose', async () => {
  for (const environment of DEFAULT_ENVIRONMENTS) {
    const manifest = await loadSimulatorSceneManifest(environment.manifestPath);
    expect(manifest.position?.[1]).toBe(0);
    expect(manifest.initialCameraPose?.position).toEqual([0, 1.2, 0]);
  }
  const livingRoom = await loadSimulatorSceneManifest(
    DEFAULT_ENVIRONMENTS[0].manifestPath
  );
  expect(livingRoom.locations?.['floor-near-obstacle']?.position[1]).toBe(0);

  const kitchen = DEFAULT_ENVIRONMENTS.find((env) => env.name === 'Kitchen');
  expect(kitchen).toBeDefined();
  const kitchenManifest = await loadSimulatorSceneManifest(
    kitchen!.manifestPath
  );
  expect(kitchenManifest.scenePath).toMatch(/simulator\/scenes\/kitchen\.glb$/);
  expect(kitchenManifest.position?.[1]).toBe(0);
  expect(kitchenManifest.initialCameraPose?.position).toEqual([0, 1.2, 0]);

  const museum = DEFAULT_ENVIRONMENTS.find((env) => env.name === 'Museum');
  expect(museum).toBeDefined();
  const museumManifest = await loadSimulatorSceneManifest(museum!.manifestPath);
  expect(museumManifest.scenePath).toMatch(/simulator\/scenes\/museum\.glb$/);
  expect(museumManifest.position?.[1]).toBe(0);
  expect(museumManifest.initialCameraPose?.position).toEqual([0, 1.2, 0]);
});
