# System Keyboard

Summon, hide, and read text from the host OS system keyboard (such as Gboard on
Android XR) using a DOM `<input>` controlled by spatial UI buttons.

This template is XR-only (`options.formFactor = 'xr'`) and disables the desktop
simulator because OS system keyboard integration only applies inside an
immersive WebXR session.

## Run

Serve the repository and open `/templates/16_system_keyboard/` on a WebXR
headset, then select **Enter XR**. Desktop browsers without WebXR display an
**XR Not Supported** message instead of launching the simulator.

## Controls

- **Summon Keyboard:** Blurs and refocuses `#main-input` so the OS keyboard
  opens even if it was previously dismissed while the field kept DOM focus.
- **Hide Keyboard:** Blurs `#main-input` to dismiss the OS keyboard.
- **Get Text:** Copies the current `#main-input` value into the spatial card.

Operating-system keyboard availability inside immersive WebXR depends on the
browser and device runtime. For spatial text fields (`xb.UITextInput`) paired
with an optional in-scene virtual keyboard that also works in the desktop
simulator, see [`samples/spatial_forms/`](../../samples/spatial_forms/).
