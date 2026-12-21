# X-Plane 12: X-Plane's FSR step, watched (stage 4, first part)

Only looks. Bench results and flight results are recorded separately.

Bench (stand-in window, 2026-12-20): with `[XPlane] Fsr` off, nothing new is wrapped and nothing is logged; with it on,
an FSR-shaped upscale (640x360 to 1280x720) and sharpening step are found in every frame, with their sizes, formats, the
command buffer (primary) and what follows them there (1 FSR step, 1 render pass).

Why it is needed: DLSS can only take the place of X-Plane's FSR step cleanly when nothing that uses FSR's picture is
recorded after it in the same command buffer (Fusion's hand-off to DLSS waits at command-buffer boundaries). Only a real
frame of X-Plane says whether that holds, and how big the picture is before and after.

## Before the flight

1. Install with "X-Plane depth and camera" ticked (Customise), and neural rendering or OptiMFG.
2. In the OptiShade menu, Performance > X-Plane: turn on "Watch X-Plane's FSR step (experimental)". Save settings, then
   start X-Plane again (it watches X-Plane make its shaders at start).
3. In X-Plane's graphics settings: Rendering resolution (FSR) **below full** (any setting).

## The flight

1. One minute anywhere, any view. The X-Plane card's "Seen" line should show the sizes (for example
   "1720x720 to 3440x1440 (50%)") and what follows the step in its command buffer.
2. Change the FSR setting once to another step and fly 30 seconds more.

## What to send

The Troubleshooter report (Send logs), which includes OptiShade\XPlane.log. Look for:

- `FSR steps in game frame N`: one line per FSR step, `upscale` and `same size (sharpening)`, with sizes and formats;
- `primary` or `secondary` command buffer (secondary would need more work);
- `after it there: ... other compute, ... render passes, ... copies` (all 0 after the sharpening step: DLSS can go
  straight in; anything else: Fusion must split X-Plane's command buffer first);
- `scene depth ... (the input's size)` (needed for DLSS's depth);
- `FSR step: N pipelines with its shape, none run` (FSR was off, or X-Plane's FSR is drawn some other way).
