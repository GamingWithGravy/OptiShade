# DLSS 5 Neural Rendering readiness contract — design only

Status: **provisional architecture; no licensed SDK or runtime integration is present**.

## Capability separation

DLSS Super Resolution, Ray Reconstruction, Frame Generation, Multi Frame Generation, and DLSS 5 3D-guided Neural Rendering are independent feature families. Never infer Neural Rendering from a `nvngx_dlss.dll` version or a generic DLSS flag.

Capability status values: `unavailable`, `sdk-not-licensed`, `unsupported-game`, `missing-engine-inputs`, `unsupported-api`, `hardware-unsupported`, `driver-unsupported`, `experimental`, and `runtime-confirmed`.

## Native adapter boundary

Reserve a versioned `IDlssNeuralRenderingAdapter` contract under `native/adapters/dlss5-neural-rendering/`. The eventual contract must negotiate capability, runtime/API/hardware/driver conditions, official input formats, engine-owned color/depth/motion/exposure/mask data, frame and swapchain ownership, resize/device-loss recovery, submission/result, diagnostics, and clean disable/unload.

The interface remains documentation-only until an authorized official SDK and supported native game integration exist. Do not invent SDK function names, resource rules, or supported APIs. Generic post-processing or an overlay cannot assume access to engine-owned inputs.

## Licensing and runtime rules

- No SDK, model, restricted library, binary, DLL swap, extraction, spoofing, or speculative proxy is included.
- No DLSS 5 option can appear enabled unless a future real native path has verified all official resources and support conditions.
- A game's own verified NVIDIA integration must coexist without replacement or a second injected implementation.
- Future payloads require independent rights review, provenance, version pins, hashes, and an explicit acquisition workflow.

## Required local readiness cases

When an authorized implementation begins, test missing/unknown driver, unsupported adapter, no motion vectors, color-only inputs, input-size mismatch, missing SDK, unloadable module, multiple providers, clean fallback, device loss, API change, frame-queue reset, update/rollback, and the guarantee that unsupported states install no DLSS 5 files. Such tests are `contract-only`, never “DLSS 5 working”.
