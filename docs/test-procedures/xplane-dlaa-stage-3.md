# X-Plane 12: DLAA with X-Plane's own jitter (stage 3)

Bench results and flight results are recorded separately. Bench (stand-in window, 2026-12-20): the viewport X-Plane
sets inside its scene pass is shifted on every frame (4145 of 4145), jitter stands aside in the cockpit view and turns
on in an outside view; the stand-in's neural feed never reached its DLSS call, so the hand-off to DLSS is not yet seen.

## Before the flight

1. Install with "X-Plane depth and camera" ticked (Customise), and neural rendering or OptiMFG so the DirectX 12 route
   runs.
2. In X-Plane's graphics settings: anti-aliasing (MSAA) **off**, FSR (render resolution) **off / 100%**.
3. In the OptiShade menu, Performance > X-Plane: turn on "Use X-Plane's depth and motion", then "DLAA (experimental)".
   Save settings.

## The flight

1. An outside view (chase or tower), parked, for 30 seconds: the X-Plane card should say DLAA "In use". Look at thin
   lines (antennas, fences, runway edges): they should be steady and smooth, not crawling.
2. Taxi and turn in the outside view for a minute: look for smearing behind the aircraft or on the ground.
3. Switch to the cockpit: DLAA says "Outside views only, for now"; the picture is as before.
4. One minute with X-Plane's FSR set to a lower render resolution (any), then back to 100%. This records the scene
   sizes for the next stage (Quality, Balanced, Performance).

## What to send

The Troubleshooter report (Send logs), which includes OptiShade\XPlane.log. Look for:

- `X-Plane's own jitter: on (In use)` and `DLSS given X-Plane's jitter: ...` (the hand-off works);
- `frames shifted` counting up (the jitter reaches the scene);
- `a viewport built into the pipeline` (if present: X-Plane draws part of its scene in a way that can't be shifted,
  DLAA stops for the run);
- if a still view slowly drifts or crawls: set `JitterSign = -1` under `[XPlane]` in OptiShade\Fusion.ini and fly
  step 1 again.

## Flights (2026-12-20)

- Tester RTX 4090 (OSD-BF85, JitterSign +1, neural rendering on): the hand-off works in a real flight (DLSS given the
  jitter, 4153 frames shifted, DLSS 3440x1440 -> 3440x1440); "jaggies got worse".
- Owner's RTX 5090 (JitterSign -1): with X-Plane's FSR on, X-Plane's dithering (reflections, glass, trees) danced; with
  neural rendering off the picture shook (nothing called DLSS, so the shifted frames reached the screen). Patch 0113:
  jitter only while DLSS took X-Plane's picture in the last 10 frames, and off while X-Plane renders below full size.
- Still open: the jitter direction, compared with neural rendering on and FSR off (sharpening off too), +1 against -1.
- Owner's RTX 5090, 22:17 (video): the aircraft copied across the sky and smearing when the camera moved. Cause: the
  depth convention picked the -1 to 1 kind in outside views (OpenGL's; X-Plane draws with Vulkan), which puts every
  pixel about 6 cm away: motion became one zoom and shift, or a screen's width off. Patch 0114: Vulkan conventions only,
  and motion beyond the picture is none. Bench motion matches the stand-in's truth to 0.01 px (the stand-in never fell
  into that convention, so the real-game check is still to come). The log's motion readings can repeat when the copy
  for them isn't run on a frame: not proof that motion froze.
