# Changes

## 1.0.148 (2026-12-18)

- Fixed Setup stopping on "Getting Setup ready…" for anyone whose Windows user folder has a short name (long names, spaces or non-English letters): Setup didn't recognise its own window and ignored it. The launcher and uninstaller had the same check and are fixed too.
- Fixed Setup getting stuck on "Getting Setup ready…" when the old OptiShade had been in games on a drive that's no longer there or asleep (a network drive or an unplugged disk). Setup now looks for the old version separately and never waits on those drives.

## 1.0.147 (2026-12-18)

- Setup no longer gets stuck replacing an older OptiShade that is still running in the background: a new "Close it for me" button closes it for you.
- Setup no longer waits on a slow or sleeping drive while it looks for an older OptiShade: after 15 seconds you can carry on, and a game it couldn't check is replaced later from OptiShade.
- Setup installs into its usual folder even when an earlier OptiShade 1.0 left files or empty folders there, instead of stopping at "That folder isn't empty".
- Setup keeps a log (Setup.log), sent with your logs from the Troubleshooter, so a problem with it can be looked into.

## 1.0.146 (2026-12-18)

OptiShade 1.0 is a complete rebuild of the app. Same idea, made faster, safer with your game files and much easier to use.

- A new launcher that finds your games, shows every file before anything changes, and puts your game back exactly as it was when you remove OptiShade.
- A new in-game menu with looks, the Look editor, effects, upscaling, neural rendering, frame generation and a hardware monitor.
- Fusion Engine for DLSS, FSR and XeSS in DirectX 11, DirectX 12 and Vulkan games, and OptiMFG for multi frame generation.
- One shared library for effect files, so you only get what your looks need.
- Offline-only installs for games whose anti-cheat can be left out of single player.
- It updates itself from now on. This is the last time you'll need to download it.
