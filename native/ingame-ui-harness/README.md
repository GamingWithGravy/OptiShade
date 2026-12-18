# In-game menu test host (developer only)

Never shipped. `node scripts/run-ingame-ui-harness.cjs` builds the effects
runtime's stand-alone test window and a screenshot-tour build of the
OptiShade menu, opens the window, and saves one screenshot per menu page to
`delete when work is complete/harness/ingame-ui/OptiShade/Screenshots/`.

`Shaders/OptiShadeTest.fx` is a small OptiShade-written test effect so the
Look Editor has sliders, a colour, a drop-down and a checkbox to show.

## Menu inside Fusion Engine

`node scripts/run-fusion-menu-test.cjs [--with-effects]` builds a plain
DirectX 11 test window (`fusion_test_window.cpp`) and a test build of
`OptiShadeMenu.dll`, lays out exactly the files a Fusion Engine install writes
(Fusion Engine as `dxgi.dll`), opens the menu on each page and saves what the
window presented to `delete when work is complete/harness/fusion-menu/shots/`.
Without `--with-effects` it is a DLSS 5 only install; with it, the effects
runtime and the OptiShade add-on are added, so the pictures also show the
effects bridge working between the two DLLs.

## Frame generation in a Vulkan window

`fusion_test_window_vulkan.cpp` (built when CMake gets
`-DOPTISHADE_VULKAN_HEADERS=<vulkan-headers>/include`) scrolls a pattern through a
Vulkan swap chain, with Fusion Engine beside it as `winmm.dll`. Frame generation needs
`[FrameGen] VulkanPresent=true` in `OptiShade/Fusion.ini` (off by default; only an
X-Plane 12 install with OptiMFG turns it on) and a test build of the menu for `OPTISHADE_TEST_FG`.
With `LogLevel=1`, `FGHooks::FGPresent` lines are game frames and `LocalPresent` lines
are frames shown. Depth and motion are flat: it proves presenting, not picture quality.

## Neural rendering in a DirectX 11 window

`fusion_test_window_dx11_dlss.cpp` (built when CMake gets `-DOPTISHADE_NGX_HEADERS=<upscaling-runtime>/external/nvngx_dlss_sdk`)
runs DLSS the way a DirectX 11 game does, answered by Fusion Engine beside it as `dxgi.dll`. `OPTISHADE_TEST_FG="300:101"`
turns neural rendering on at frame 300 (`100` turns it off).
