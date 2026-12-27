# Licences

OptiShade uses these projects. Each one's licence is in its folder under `components/<name>/licences`, and its exact version and source in `component.json`.

| Part | Project | Licence | How it is used |
| --- | --- | --- | --- |
| [atmosphere-mod](components/atmosphere-mod) | AtmosphereMod v0.10.0 | AtmosphereMod Freeware Licence 1.0 (all rights reserved except as granted); OptiShade installs it with the author's permission, and the author's README documents OptiShade 1.0 fetching the release and installing it | Downloaded from its author or vendor, unmodified |
| [dlssg-compat](components/dlssg-compat) | dlssg_for_sm86 v0.4.3-bugfix2 | MIT (see licences/); the NVIDIA frame generation runtime it carries is NVIDIA's signed file under NVIDIA's terms | Downloaded from its author or vendor, unmodified |
| [effect-packs/anagrama](components/effect-packs/anagrama) | nullfrctl reshade-shaders  | None stated (All Rights Reserved, see licences/README) | Downloaded from its author or vendor, unmodified |
| [effect-packs/fusion-cinema](components/effect-packs/fusion-cinema) | Fusion Cinema (OptiShade)  | GPL-3.0 (see licences/) | OptiShade's own effect; OptiShade comes with its source, the .fx file itself |
| [effect-packs/prod80](components/effect-packs/prod80) | prod80-ReShade-Repository  | MIT (see licences/) | Downloaded from its author or vendor, unmodified |
| [effect-packs/standard](components/effect-packs/standard) | reshade-shaders (slim)  | Per-file licences (see licences/ and each shader's header) | Downloaded from its author or vendor, unmodified |
| [effect-packs/sweetfx](components/effect-packs/sweetfx) | SweetFX  | MIT (see licences/) | Downloaded from its author or vendor, unmodified |
| [effects-runtime](components/effects-runtime) | ReShade v6.8.0 | BSD-3-Clause | Changed by OptiShade |
| [evaporate](components/evaporate) | Evaporate v2.1.1 | Its author's own licence, for Gravy / OptiShade only (LICENSE in the repository, commit 99b832d2707, 27 December 2026; see licences/): OptiShade may download, install and uninstall it through its components page, and nothing else. Every other right stays with the author. The parts it comes with keep their own licences (its THIRD-PARTY.txt): Node.js (MIT), node-simconnect (LGPL-3.0-or-later), debug and ms (MIT), ini (ISC); airport positions from OurAirports (public domain). | Downloaded from its author or vendor, unmodified |
| [framegen-runtime](components/framegen-runtime) | MFG-Unlocker v1.7.3 | MIT | Downloaded from its author or vendor, unmodified |
| [fs24-tonemapper](components/fs24-tonemapper) | FS24 Native Tonemapper v1.1.3 | Proprietary (PolyForm Strict 1.0.0) with the author's additional permission for installation through OptiShade (see LICENSE.md). Third-party parts keep their own licences (in the release, FS24NativeTonemapper/licenses). | Downloaded from its author or vendor, unmodified |
| [glass-cockpit-fix](components/glass-cockpit-fix) | Glass Cockpit DLSS Fix v1.1.0 | GPL-3.0-only, with the author's permission to bundle and install the official unmodified releases with OptiShade (see NOTICE.md) | Downloaded from its author or vendor, unmodified |
| [neural-model](components/neural-model) | DLSS neural rendering model by NVIDIA Corporation, and an adapted build of it v10 | NVIDIA's runtime file (NVIDIA RTX SDKs licence terms, see licences/). NVIDIA doesn't publish it on its own. The RTX 50 file is NVIDIA's, unchanged and signed by NVIDIA; the adapted one for older cards is downloaded on the user's PC from the GitHub release below. | Not in this repository |
| [nr-feeder](components/nr-feeder) | DLSS5-Feeder v2.0.0 | MIT (see licences/); portions from dlss5-dx11-bridge (MIT); MinHook (BSD-2-Clause); Dear ImGui (MIT) | Changed by OptiShade |
| [nvapi-sdk](components/nvapi-sdk) | NVIDIA NVAPI SDK (R620 Developer SDK) v620.0-developer | MIT (see licences/) | Used unmodified |
| [nvidia-runtime](components/nvidia-runtime) | NVIDIA DLSS SDK v310.9.16 | NVIDIA RTX SDKs licence, which allows the runtime files to be distributed with applications (see licences/) | Downloaded from its author or vendor, unmodified |
| [raindropz](components/raindropz) | RainDropz v1.1.4 | RainDropz freeware licence: personal, noncommercial use; no rehosting or distribution without the author's written permission. Its section 'OptiShade permission' lets OptiShade download, extract, install and update it from his GitHub releases (LICENSE.txt at the tag) | Downloaded from its author or vendor, unmodified |
| [upscaler-libraries](components/upscaler-libraries) | Intel XeSS SDK v3.0.2 | Intel Simplified Software License (redistribution of the unmodified binaries with the notice), and AMD's FidelityFX SDK licence for AMD's files (see licences/); Microsoft's DirectX 12 Agility SDK licence for D3D12Core.dll | Downloaded from its author or vendor, unmodified |
| [upscaling-runtime](components/upscaling-runtime) | OptiScaler-DLSSNR-PreSR-Multipass (fork of OptiScaler) v0.8.91 | GPL-3.0 | Changed by OptiShade; its complete source is a file in each release |

Other makers' mods, not part of OptiShade: Evaporate by adhyanmavuri-tech; FS24 Native Tonemapper by Lupo; RainDropz by JJ. A player can add them through OptiShade; none of the mods themselves are in this repository or in OptiShade's downloads.

Fusion Engine is GPL-3.0. The source of the version in each release, every OptiShade change included, with the scripts that fetch the pinned upstream commit and build it, is the file OptiShade-Fusion-Engine-Source-1.0.157.zip beside Setup in [that release](https://github.com/GamingWithGravy/OptiShade/releases).

OptiShade's own changes to the effects runtime and the neural rendering feed are covered by the OptiShade Licence from version 1.0.157; the projects themselves keep their own licences.

The effect packs belong to their authors; see their folders. The rest of OptiShade is covered by the OptiShade Licence in [LICENCE.md](LICENCE.md). That includes the launcher, Setup, the uninstaller, the in-game menu and the X-Plane plugin, which are not open source and whose source isn't here. The launcher runs on Electron (MIT) and Chromium; their licences come with OptiShade, in its `licences/electron` folder.
