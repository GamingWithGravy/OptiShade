# OptiShade Core V1

Core V1 is an independently authored Windows x64 library that validates the launcher-to-native ABI, reports component identity and capabilities, returns structured diagnostics, and owns a standalone GPU image-pass lifecycle. Its local test host generates RGBA8 frames, runs an original channel-gain compute pass, verifies every output pixel across two dimensions, checks an invalid frame and post-shutdown behavior, then writes one small PPM evidence image.

This proves only that Core can execute a GPU pass from a standalone local host on the detected hardware. It does not access a game folder, load game processes, use a network, install a background process, capture/present a game frame, or connect to Flight Simulator 2024. Its capability report explicitly returns `graphics_route_status = standalone GPU only`; the simulator integration route and game compatibility remain unverified. The test gain kernel is a validation fixture, not an in-game control surface or a replacement for the separate Image Effects component.

## Build

From the workspace root, run `npm run build:native-core`. The build uses the installed Visual Studio 2022 x64 C/C++ toolchain and Windows graphics SDK through CMake, writes compiler output under `delete when work is complete/native-core-build/`, runs the native ABI and GPU image-pass host, checks the PE machine type and payload hash, then writes a versioned package folder under `delete when work is complete/native-core-package/`. The evidence image is `core-gpu-test.ppm` in the same cleanup build folder.

The package uses only Windows SDK headers and system graphics/runtime libraries. It has no third-party runtime dependencies. Distribution licensing remains owner-review-required; the build report identifies the source tree and compiler/version evidence.
