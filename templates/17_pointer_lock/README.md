# Pointer Lock

Use `SimulatorMode.POINTER_LOCK` for first-person mouse look and center-ray
spatial UI selection in the desktop simulator.

This template requires the desktop simulator (`options.formFactor = 'desktop'`)
and autostarts it in `SimulatorMode.POINTER_LOCK`.

## Run

Serve the repository and open `/templates/17_pointer_lock/` in a desktop
browser.

## Controls

- **Lock Pointer:** Click the canvas or select **Lock Pointer** to capture
  cursor movement.
- **Look Around:** Move the mouse while pointer lock is active.
- **Move Camera:** Use **W**, **A**, **S**, **D** to move and **Q**, **E** to
  move down and up.
- **Select:** Left-click while locked to trigger the center-ray UI action (for
  example, **Unlock Pointer**).
- **Unlock Pointer:** Press **Esc** or select **Unlock Pointer**.
