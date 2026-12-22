# Licences

OptiShade uses these projects. Each one's licence is in its folder under `components/<name>/licences`, its exact version and source in `component.json`, and OptiShade's changes to it in `patches`.

| Part | Project | Licence | How it is used |
| --- | --- | --- | --- |
| [atmosphere-mod](components/atmosphere-mod) | AtmosphereMod v0.10.0 | AtmosphereMod Freeware Licence 1.0 (all rights reserved except as granted); OptiShade installs it with the author's permission, and the author's README documents OptiShade 1.0 fetching the release and installing it | Downloaded from its author or vendor, unmodified |
| [dlssg-compat](components/dlssg-compat) | dlssg_for_sm86 v0.4.3-bugfix2 | MIT (see licences/); the NVIDIA frame generation runtime it carries is NVIDIA's signed file under NVIDIA's terms | Downloaded from its author or vendor, unmodified |
| [effects-runtime](components/effects-runtime) | ReShade v6.8.0 | BSD-3-Clause | Built from the pinned source with OptiShade's patches |
| [framegen-runtime](components/framegen-runtime) | MFG-Unlocker v1.7.3 | MIT | Downloaded from its author or vendor, unmodified |
| [fs24-tonemapper](components/fs24-tonemapper) | FS24 Native Tonemapper v1.1.3 | Proprietary (PolyForm Strict 1.0.0) with the author's additional permission for installation through OptiShade (see LICENSE.md). Third-party parts keep their own licences (in the release, FS24NativeTonemapper/licenses). | Downloaded from its author or vendor, unmodified |
| [glass-cockpit-fix](components/glass-cockpit-fix) | Glass Cockpit DLSS Fix v1.1.0 | GPL-3.0-only, with the author's permission to bundle and install the official unmodified releases with OptiShade (see NOTICE.md) | Downloaded from its author or vendor, unmodified |
| [neural-model](components/neural-model) | DLSS neural rendering model by NVIDIA Corporation, and an adapted build of it v10 | NVIDIA's runtime file (NVIDIA RTX SDKs licence terms, see licences/). NVIDIA doesn't publish it on its own. The RTX 50 file is NVIDIA's, unchanged and signed by NVIDIA; the adapted one for older cards is downloaded on the user's PC from the GitHub release below. | Not in this source |
| [nr-feeder](components/nr-feeder) | DLSS5-Feeder v2.0.0 | MIT (see licences/); portions from dlss5-dx11-bridge (MIT); MinHook (BSD-2-Clause); Dear ImGui (MIT) | Built from the pinned source with OptiShade's patches |
| [nvapi-sdk](components/nvapi-sdk) | NVIDIA NVAPI SDK (R620 Developer SDK) v620.0-developer | MIT (see licences/) | Built from the pinned source with OptiShade's patches |
| [nvidia-runtime](components/nvidia-runtime) | NVIDIA DLSS SDK v310.9.16 | NVIDIA RTX SDKs licence, which allows the runtime files to be distributed with applications (see licences/) | Downloaded from its author or vendor, unmodified |
| [upscaler-libraries](components/upscaler-libraries) | Intel XeSS SDK v3.0.2 | Intel Simplified Software License (redistribution of the unmodified binaries with the notice), and AMD's FidelityFX SDK licence for AMD's files (see licences/); Microsoft's DirectX 12 Agility SDK licence for D3D12Core.dll | Downloaded from its author or vendor, unmodified |
| [upscaling-runtime](components/upscaling-runtime) | OptiScaler-DLSSNR-PreSR-Multipass (fork of OptiScaler) v0.8.91 | GPL-3.0 | Built from the pinned source with OptiShade's patches |

Fusion Engine (`components/upscaling-runtime`) is GPL-3.0. Its complete source is this repository with the upstream commit pinned in its `component.json`: `scripts/fetch-component-sources.cjs` downloads that commit and `scripts/build-runtimes.cjs` applies OptiShade's patches (published under the same licence) and builds it, exactly as each release is built.

Looks and effect packs belong to their authors; see their folders. The rest of OptiShade is covered by the OptiShade Licence in [LICENCE.md](LICENCE.md).
