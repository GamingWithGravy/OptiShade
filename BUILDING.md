# Building OptiShade

Windows 11, Node 22 or 24, Git, and the Visual Studio 2022 Build Tools with CMake and the C++ desktop tools.

```text
npm ci
node scripts/fetch-component-sources.cjs     the pinned upstream sources
node scripts/build-runtimes.cjs              Fusion Engine and Image Effects, with OptiShade's patches
node scripts/build-ingame-ui.cjs             the in-game menu
node scripts/build-nr-feeder.cjs             neural rendering for games without DLSS
node scripts/build-xplane.cjs                the X-Plane plugin
node scripts/fetch-effect-packs.cjs          the effect packs, for a package
npm run test:all
node scripts/package-tester.cjs --live       Setup for a release (installed copies update themselves from it)
```

Everything built goes to `delete when work is complete/`. It is only output and caches, and safe to delete.

Not in this source: NVIDIA's neural rendering model (`bundled/neural-model`), which a package needs and which isn't ours to publish.
