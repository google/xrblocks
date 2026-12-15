# Planes

Detect physical planes, visualize their wireframes, and place an object on a
horizontal surface.

## Run

Serve the repository and open `/templates/15_planes/`, then enter XR or use the
desktop simulator.

## Controls

Look around the room while the template searches for a horizontal plane (such
as a table or floor) for up to 15 seconds. Detected plane outlines are shown in
yellow.

After the initial search ends, each click, tap, or pinch triggers one placement preview based on your current view. The template moves and shows the cylinder only if its entire footprint fits on a plane and the cylinder clears scene obstacles. Otherwise, it leaves the cylinder unchanged and logs the reason to the console.
