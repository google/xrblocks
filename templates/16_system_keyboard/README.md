# System Keyboard

Summon, hide, and read text from the host OS system keyboard (such as Gboard on
Android XR) using a DOM `<input>` controlled by spatial UI buttons.

## Run

Serve the repository and open `/templates/16_system_keyboard/`, then enter XR
on a headset or use the desktop simulator.

## Controls

- **Summon Keyboard:** Blurs and refocuses `#main-input` so the OS keyboard
  opens even if it was previously dismissed while the field kept DOM focus.
- **Hide Keyboard:** Blurs `#main-input` to dismiss the OS keyboard.
- **Get Text:** Copies the current `#main-input` value into the spatial card.

On desktop, focusing the text field pauses simulator keyboard navigation so you
can type directly into the input. Operating-system keyboard availability inside
immersive WebXR depends on the browser and device runtime. For spatial text
fields (`xb.UITextInput`) paired with an optional in-scene virtual keyboard, see
[`samples/spatial_forms/`](../../samples/spatial_forms/).
