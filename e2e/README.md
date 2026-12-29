# XR Blocks E2E Tests

Browser-level end-to-end tests for XR Blocks, separate from the colocated
Vitest suite (`npm test`). These drive the real built SDK in a real Chromium
page.

## Layout

| Path                                     | Purpose                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `playwright.config.ts`                   | Playwright config; `sim-webgl` and `sim-webgpu` projects                 |
| `global-setup.ts` / `global-teardown.ts` | Static repo server on an ephemeral port (bind 0)                         |
| `server.ts`                              | Minimal static file server used by the fixtures                          |
| `drivers/types.ts`                       | `XRTestDriver` interface shared by all drivers                           |
| `drivers/simulator.ts`                   | Desktop-simulator driver (`?debug=1&xrAutomation=1` + `EmbodiedControl`) |
| `fixtures/boot.ts`                       | Test fixture that boots the harness app                                  |
| `fixtures/apps/harness.html`             | Deterministic probe app (probe, grabbable, UI card; `?edgeCard=1` edge)  |
| `fixtures/session-replay.ts`             | Helpers for the session replay demo specs (simulator and IWER)           |
| `scenarios/`                             | Specs                                                                    |

## Running

```bash
npm run build:sdk      # harness loads /build/xrblocks.js
npx playwright install chromium
npm run test:e2e
```

Useful knobs:

- `E2E_GL=vulkan|swiftshader` — GPU backend flags (default: vulkan locally,
  swiftshader in CI).
- `E2E_CHANNEL=chrome` — use installed Chrome when the bundled headless shell
  has platform-specific display/GPU issues. Omit to use bundled Chromium.
- `npm run test:e2e -- --project=sim-webgl` — one backend.
- `E2E_GL=swiftshader npm run test:e2e -- --project=sim-webgl phone-companion.spec.ts`
  — the real sample plus a second phone page in the same BrowserContext, paired
  by entering the headset code over BroadcastChannel and accepting matching
  verification digits. Exercises touchpad pointing, button selection, slider
  dragging, native text editing and pointer recovery after Done, without a broker.

### GNM Head Explorer

The Quest 3 tests import a face preset and check that it survives entry into immersive AR and VR. They turn off **Eyes follow camera** so gaze tracking doesn't overwrite the imported eye rotations.

The WebXR CI job downloads and caches the [sample's pinned model files](https://github.com/xrblocks/assets-gnm/tree/35ab2adcfd38ebc8741b89c8fa96b19e39076cf8). To run the tests locally, put `gnm_head_web.bin` and `gnm_samplers_web.bin` in `samples/avatar_lab/gnm/assets/`. The tests skip if either file is missing. The sample still loads JavaScript dependencies from CDNs.

```bash
npm run test:e2e -- --project=xr-iwer xr-gnm-preset-persistence.spec.ts
```

## How the simulator driver works

The harness app is booted with `?debug=1` (exposes `window.xb`) and
`?xrAutomation=1` (the shared automation preset: auto-started simulator,
hands + camera + context enabled). Deterministic time control comes from the
`embodied-control` addon, which pauses the core after init and advances it
only via `step()`.

## Adding scenarios

Write specs against the `XRTestDriver` interface in `drivers/types.ts`, not
against the simulator driver directly — a WebXR driver (IWER-backed) is
planned so the same scenarios run against emulated immersive sessions.
