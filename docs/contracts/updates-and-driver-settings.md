# Updates, own files and NVIDIA settings

## Updates (Update Manager)

- `createUpdateCheck` compares each install record with OptiShade's own runtimes, the pinned downloads and the user's own files. It reads nothing in a game folder and goes nowhere online.
- Online: OptiShade's release (once its repository is set) and the authors' releases of add-ons that are in a game. Looked for once when the launcher's window opens (`launcher-settings.json`, `checkUpdates`, on by default) and from the Check button. Never in the background, never from a game.
- The navigation entry and the top bar turn orange while anything is ready.
- "Update all" reviews every game first (exact files, saved choices) and applies only the reviewed fingerprint. One that can't be updated doesn't stop the others.

## Changing a model or DLSS file

Adding or removing the user's own model or DLSS files, or choosing a DLSS version, lists the installed games it changes. On confirmation `installer.swap` replaces only those files in the games that are closed; the rest of the record stays. Games left out show in the Update Manager.

## Own add-ons

`.addon64` and `.addon32` files are checked (a DLL of the bitness the name says, not one of OptiShade's) and kept in `Add-ons` in OptiShade's data folder. A game gets one through the reviewed install (role `own-addon`), in its OptiShade folder; it is put back by repair and removed on its own. They wait while Image Effects is out of the game.

## Looks for particular games

A look's manifest can name `games` (EXE names). It is offered only there, and kept where it already is.

## NVIDIA settings

"OptiShade NVIDIA Settings.exe" (NVAPI, `native/setup-starter/nvidia_settings.cpp`) reads and changes a fixed list of settings in one game's driver profile and reads the card's power limits. It runs only for the page, prints one JSON line and exits. If the driver refuses to save without an administrator, it runs once more through Windows' prompt. What each setting was before OptiShade's first change is kept in `nvidia-settings.json`, put back by "Put back what it was" and by uninstalling; a profile OptiShade made is removed when nothing is left in it.

## Power and heat (in game)

`[DlssNr] CoolTarget` (default 75 % of the card's default limit; 0 off), `CoolFirst` (2, the default: only the model's resolution gives way and frames are never held back; 0: the model first, then frames; 1: frames only), `CoolMinFps`. Power is read from the driver once a second, only while neural rendering runs. `[DlssNr] FeedSmoothing` (default off): games without DLSS no longer run a DLSS step before the model.

Measured on an RTX 5090 at 4K, 60 fps, test windows: feed route 556 W before and 430 W after with the RTX 20-40 model (316 W with the RTX 50 model); at 75 % model resolution 330 W and 256 W. Uncapped, the 75 % limit settles near 455 W from 582 W.

The power guard stands down while the card's own enforced limit is at or below its target. The launcher can lower that limit (NVML, `limit` in the same helper): from the card's minimum to its default, never above, with Windows' administrator prompt; the driver forgets it at the next restart.

First real run (X-Plane 12, RTX 5090, 4K, 6x XeSS frame generation, 2026-11-24): 524-536 W with neural rendering, the guard put the model at 67 % and the frame rate at its 30 FPS floor (184 shown), 470-475 W. The game and 6x frame generation use most of that power; the card's own limit is the way to go lower.

Second X-Plane run with the card's limit at 450 W (2026-11-24): neural rendering at full size and 6x: 171 FPS shown (27-28.5 from the game), 450 W, 62 °C. Both off: 33 FPS, 351 W, GPU 75 %, 59 °C. Showing a Vulkan game through DirectX 12 costs about 1.15 ms a frame at 4K in the test window (0.60 to 1.75 ms), so the game's own 33 FPS isn't explained by it. The screen is 138 Hz: the Performance page now says when frame generation makes more frames than the screen shows and offers the multiplier that fills it (5x here).

## OptiMFG versions, and VR

OptiMFG: any pinned release that is already here and works stays in use, and counts as up to date (`expectedFramegen`). 1.0.30 and 1.0.31 moved 1.7.0 up to 1.7.1, which set off Windows Security on a tester's PC; 1.0.32 took that back. A release antivirus removes is not fetched again for a month, and one part that cannot be put in place no longer undoes the whole update (`failedRole`). A review that finds nothing to change clears the mark for that session, whatever the quick look said.

VR (MSFS 2024, RTX 5080, tester): the model started at the eye size (2496x2688) with no errors, and a second model at once gets its own driver handle here, so why it looked weak isn't known. Looks (Image Effects) only change the desktop picture: the headset's picture goes through OpenXR, where the effects runtime isn't loaded. Fusion Engine now logs every change in what each picture got (changed of asked, history resets, reason left out), and the menu shows how many pictures the model changes.

## Saving in the menu (1.0.31)

Looks are saved with Save look, shown only on Image effects and the Look editor. Everything else (colours, opacity, menu size and scale, keys, readouts, hot-swap looks, neural rendering, XeSS frame generation) applies at once and is written by Save settings; until then every page says "Settings not saved" in orange, closing the menu says it once, and Revert goes back to what is saved. Shortcuts that switch something in game count as changes too. Kept without asking: the look in use (the effects runtime writes it), the last page, favourites, recent looks, the editor's split, and what lives in another part's own file (OptiMFG's own control file, GlassFix).

## Starting games, deleted looks, the last log (1.0.33)

Play starts a game through Windows' own shell from a shortcut (the game's folder, the user's own rights, none of OptiShade's environment). `library:play-check` waits up to 25 s for it, checks again 8 s later, and writes the outcome to the launcher's `play.log`. A look the user deleted stays deleted (Repair or adding it again brings it back) and isn't reported as a problem. Fusion Engine keeps the run before as `Fusion.1.log`.

X-Plane 12 in VR (tester, 2026-11-24): the headset's pictures are 2496x2688 through OpenXR; the log only shows the model changing the 2560x1440 desktop picture.
