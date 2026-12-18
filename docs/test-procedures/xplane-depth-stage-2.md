# X-Plane 12 depth and motion, stage 2

Neural rendering and frame generation get X-Plane's own depth and motion in place of estimated (or flat) ones. Its own path and its own switch: `[XPlane] Feed`, off until turned on in the menu (Performance, X-Plane card). Off, their inputs are exactly what they were. Patch 0042, `native/xplane` (the plugin, share version 2).

## How it works

- Each frame, X-Plane's depth (MSAA resolved to its first sample) is copied at the end of its last pass into a texture shared with DirectX 12.
- The plugin gives the camera and the aircraft. Four ways of knowing the camera in time for the frame are compared with the depth (as the frame is drawn, flight loop matrix, flight loop angles, predicted); the one that agrees best is used, and none is used under 75 %.
- A compute shader makes the motion of every pixel. The aircraft's own parts (a box around it, and anything within 2 m in an inside view) move with the aircraft, not with the world: without that the cockpit would smear in flight.
- A jump (another view, a reset) is passed on as a history reset.

## Bench (`build-xplane.cjs --test`, `X-Plane.exe <frames> fly big ...`)

Motion read back from the GPU against the real motion at nine places: the same to 0.01 to 0.03 px, orbiting and from the cockpit of a turning aircraft, with render passes, dynamic rendering and MSAA 8x, with neural rendering, frame generation and both.

## Test flight

1. Performance, X-Plane card: turn on "Use X-Plane's depth and motion". Move the camera until "Now" says In use. Save settings.
2. Neural rendering on. Cockpit, parked: look around. Then fly: straight, a turn, look around. Then external: orbit, and fly past.
3. Turn the switch off and on while watching the cockpit edges and the ground.
4. Frame generation on, the same again.
5. Save logs. `XPlane.log` says which camera was chosen, how many frames were given and missed, and the motion at nine places.

Not covered: VR, other aircraft and propellers (they move with the world here), clouds (they turn with the camera).
