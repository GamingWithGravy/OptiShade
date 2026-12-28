# OptiShade 1.0.159

OptiShade makes your games look and run better. One launcher finds your games and sets everything up, and one menu in the game lets you change it while you play.

This is the big 1.0 update: the whole app has been rebuilt from scratch. It's faster, safer with your game files, and much easier to use.

## What's new

- **A new launcher.** It finds your games, shows you exactly what goes into each one before anything changes, backs up what it replaces, and takes it all out cleanly.
- **A new in-game menu.** Looks and the Look editor, effects, upscaling, neural rendering, frame generation, a hardware monitor and your keys, all in one place.
- **Fusion Engine.** DLSS, FSR and XeSS in DirectX 11, DirectX 12 and Vulkan games, and neural rendering on RTX cards.
- **OptiMFG.** Multi frame generation, set from the menu.
- **Image Effects.** Looks and effect files kept in one library that every game shares. Get only what your looks need, and remove what you don't use.
- **Updates by themselves.** OptiShade checks for a new version when it opens, downloads it, checks it and puts it in. You never need to download the installer again.
- **Troubleshooter.** Checks your installs and, when you ask, sends your logs to the OptiShade team.

Nothing runs in the background: no service, tray app or scheduled task. Only the files OptiShade puts in a game run, and only while you play.

## Screenshots

| | |
| --- | --- |
| ![Home](docs/screenshots/home.png) | ![Library](docs/screenshots/library.png) |
| ![Components](docs/screenshots/components.png) | ![Image Effects](docs/screenshots/image-effects.png) |
| ![Performance](docs/screenshots/performance.png) | ![Driver settings](docs/screenshots/driver-settings.png) |
| ![Updates](docs/screenshots/updates.png) | ![Support](docs/screenshots/support.png) |
| ![Keys](docs/screenshots/keys.png) | ![Settings](docs/screenshots/settings.png) |
| ![Gallery](docs/screenshots/gallery.png) | ![Clean up](docs/screenshots/clean-up.png) |

## Download

Get **OptiShade-Setup-<version>.exe** from [Releases](https://github.com/GamingWithGravy/OptiShade/releases/latest) and run it. It installs for your Windows user, with no administrator rights. Everything else it needs is downloaded when you add OptiShade to a game.

After that, OptiShade keeps itself up to date. Each update is checked against the hash GitHub publishes for it, and it goes in all at once or not at all.

**Not for VR yet.** OptiShade is made for playing on a monitor. Using it with a VR headset isn't supported for now, so play VR without it.

**Not for multiplayer games.** Some games' anti-cheat bans accounts for mods. Where a game can be played offline without its anti-cheat, OptiShade only installs for offline play and puts the game back as it was when you remove it.

## Source and licences

OptiShade is not open source, and its source isn't in this repository. Some of what it uses is:

- **Fusion Engine** is GPL-3.0. Its complete source, with every OptiShade change to it, is **OptiShade-Fusion-Engine-Source-1.0.159.zip** beside Setup in [the release](https://github.com/GamingWithGravy/OptiShade/releases/tag/v1.0.159). Each release has its own. You may use, change and share it under that licence.
- **Licences and exact versions** of everything OptiShade uses. They're listed in [LICENCES.md](LICENCES.md).

What changed in each version is in [CHANGELOG.md](CHANGELOG.md).

**Reverse engineering OptiShade, or reusing any of it in another product, isn't allowed.** Apart from the open-source parts listed in [LICENCES.md](LICENCES.md), it is covered by the [OptiShade Licence](LICENCE.md): its code, wording, layouts, artwork and looks may not be put into another product, by hand or with an automated tool.

Claude was used to translate the app.

OptiShade is made by Gravy.
