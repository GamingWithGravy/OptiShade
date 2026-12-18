# X-Plane 12 depth and motion, stage 1

The first step towards DLSS in X-Plane 12. It only looks: the picture doesn't change, nothing is fed to neural rendering, frame generation or an upscaler.

Its own path: the `xplane` part (X-Plane 12 only, never ticked by itself), the plugin `Resources/plugins/OptiShadeXPlane/64/win.xpl` (`native/xplane`, built by `scripts/build-xplane.cjs`), `[XPlane] Depth` in Fusion.ini and Fusion Engine's `misc/optishade_xplane.*` (patch 0039). With the part off no Vulkan function is wrapped by it and the installed files are the same as before.

## What it does

- The plugin reads the camera's matrices once a frame and shares them inside X-Plane's own process.
- Fusion Engine lists X-Plane's depth passes, copies a pair of depth pictures every 2 seconds while the camera moves (40 pairs at most) and checks that points seen in one land where the other says, with X-Plane's camera. It tries each depth convention, both ways up, and camera delays of -3 to +3 frames.
- `OptiShade/XPlane.log` has the passes and results; `OptiShade/XPlane/depth-*.bmp` are the depth pictures (6 at most). Save logs includes both.

## Test flight

1. Launcher: X-Plane 12, Parts, "X-Plane depth and motion (experimental)", Add, check the list, confirm.
2. X-Plane: FSR off, desktop, not VR. Anti-aliasing (MSAA) as it normally is.
3. Load any aircraft parked at an airport. External view. Move the camera slowly around the aircraft, also closer and further, for two minutes. Then one minute in the cockpit looking around.
4. OptiShade menu, Performance, X-Plane card: note Camera, Depth and Check.
5. Quit X-Plane. Launcher: Support, save logs.

Passes when one depth has over 90 % of points agreeing, with far ones (over 30 m) close to that, and the same convention and delay in nearly every pair. In the test window (`build-xplane.cjs --test`) a known scene gives 91 to 94 %; the rest are edges.

First flight (2026-11-24, 1.0.34, owner's PC, 4K, MSAA 8x): plugin and camera fine, no crash; the scene's depth (D32FS8, 8 samples, drawn into eight times a frame, dynamic rendering, reversed, infinite far) could not be copied and empty single-sample ones were compared. 1.0.35 resolves the first sample with an empty dynamic rendering pass, prefers the depth drawn into most, and leaves out ones that hold nothing. Test window `msaa` (8 samples, stencil, read-only last pass): about 87 % (its blocks are coarse).

Second flight (2026-11-24, 1.0.35, owner's PC, 4K): passed in the cockpit, with MSAA 8x and with it off. Reversed depth (near 1, far 0), distance = 0.05924 / depth, camera one frame on, 98.4 to 99.3 % of points within 1 %, middle error 0.03 to 0.14 %. The pictures show the cockpit, ground, trees and hills whole. Not yet checked: external views and a camera that moves (the camera only turned), VR.
