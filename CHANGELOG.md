# Changes

## 1.0.149 (2026-12-21)

- Fixed games crashing or freezing on the loading screen with Logitech wheels and G HUB, and with some game plug-ins (American Truck Simulator, Euro Truck Simulator 2, Assetto Corsa Competizione, Microsoft Flight Simulator): a controller's software opening the same device again no longer loops until the game runs out of memory.
- Fixed a crash after the game's display was rebuilt (changing DLSS quality, for example), where the game's window messages went round in a loop.
- The frame rate lock is the game's own frame rate. With frame generation on it held the frames shown, so a 40 FPS lock with 4x left the game at 10 frames a second and everything felt slow.
- Microsoft Flight Simulator 2024 black ground: when the game's DLSS refuses every frame, OptiShade switches that session to XeSS so the world stays visible at any DLSS setting (DLAA, Quality, Balanced, Performance), and the report says what DLSS was given so the cause can be found. The log isn't flooded any more.
- Fixed Microsoft Flight Simulator 2020 crashing as the game's DLSS starts (RTX 50 cards): DLSS is always given what matches how it was opened, and Image Effects no longer trips over it.
- The OptiShade menu and readouts sit over Image Effects again (DirectX 11 and 12), as before 1.0: effects that gather frames, like long exposure, no longer take the menu in.
- Snapshot notices show at the top of the screen again.
- Neural rendering is much lighter in games without an upscaler at high resolution (X-Plane 12 at 4K, for example): the model works at about 2560x1440 unless you pick a model resolution yourself (Neural rendering > Model resolution: Automatic).
- FS24 Native Tonemapper by Lupo can be installed from OptiShade (Microsoft Flight Simulator 2024: Library, Update, Customise), with its author's permission: OptiShade downloads his official release unchanged, sets up its tablet app and prepares its shaders from your sim. After a sim update, Play prepares them again before the sim starts, so loading doesn't crawl while the tone mapper adapts them. Removing OptiShade from the sim removes it too, keeping your settings and presets.
- Best settings for this PC on every card: without neural rendering it picks the frame generation multiplier (where OptiShade can change it while the game runs) and a frame rate lock only if it saves power or evens out the frames without losing smoothness. With neural rendering on it tunes neural rendering as before.
- Performance tests on the Performance page that don't need neural rendering: Measure (half a minute of your game: average and 1% low frame rate, frame time, power and graphics memory, with your last runs side by side to compare game settings), and a frame generation test that tries each multiplier and picks the lowest one that reaches your screen's refresh rate.
- Neural rendering's Fine-tuning (Colour kept, Detail kept, Highlight guard) in every game where neural rendering runs, not only games without DLSS: set Colour kept to 0 to keep the game's own colours.
- Power and heat: Balanced (75% of your card's power limit while neural rendering runs) is set for you until you pick another level or keep a Best settings result; the menu says so, and says when the rest of the power is the game and frame generation.
- Settings presets in the OptiShade menu (Settings): save all your settings under a name and switch between them in one click.
- FPS counter: show FPS only, and pick a solid, see-through or no background (with no background it's numbers only; the outline to move it shows while the mouse is over it with the menu open).
- Launcher text size, up to 150%, in Settings > Layout.
- RTX 20 and 30 cards: the menu no longer says OptiMFG isn't installed when the RTX 20/30 frame generation package is, and Best settings for this PC shows on that Performance page too.
- The Looks list always shows the looks in the game's Looks folder, even when the look in use is from somewhere else.
- GlassFix: its settings in the menu now reach the add-on (from the next sim start), and its on or off state is shown as the add-on has it. GlassFix 1.1.1.
- The neural rendering feed for games without DLSS has no separate panel any more: its finer settings (colour and detail kept, highlight guard, highlight protection) are in the menu's Neural rendering page, in games that use it.
- Fusion Engine's status says when it's still starting, instead of "not running".
- The OptiMFG page says that some games, Microsoft Flight Simulator among them, turn frame generation off in their menus and loading screens.
- Removing AtmosphereMod from the last game also removes the shaders OptiShade built for it. Your AtmosphereMod settings stay.
- The Troubleshooter checks AtmosphereMod's shaders against the sim (after a sim update they need building again), and the logs include GlassFix's settings, AtmosphereMod's install log and the neural feed's crash dump.
- A suggestion box in Help, sent to the OptiShade team on its own, without logs.
- The menu warns when the game's own frame generation runs together with OptiShade's (two at once stutter), when the game's own frame generation makes frames without your look (AMD and Intel cards, the picture flickers), and when Before upscaling runs with GlassFix (it can mark cockpit screens).
- Fixed short flickers and brightness changes every minute or two with frame generation and a power level on, also with the camera still (seen in X-Plane): the power guard counted frame generation's frames as the game's, thought there was power to spare, made the neural model larger and then smaller again. It now counts the game's own frames.
- X-Plane: "DLSS anti-aliasing first" is no longer offered, as X-Plane's DLAA (Performance page) does that job. If it's on, it still shows with a note so you can turn it off: with both on, DLSS ran over the whole picture twice as hard for nothing and used a lot more power.
- Reports now show each time a game goes over the graphics memory Windows lets it have (how much, and the highest of the session) and whether Resizable BAR is on, so memory trouble on long flights can be pinned down. The Troubleshooter names it from three times.
- Portuguese (Portugal) is now a language of its own, next to Portuguese (Brazil): Settings > Language.
- Fixed small dark squares flickering in cutscenes with neural rendering's "Passes take turns" (Red Dead Redemption 2): at a camera cut, the passes no longer carry their last edits onto the new shot.
- Fixed OptiShade naming a graphics card you no longer have (an RTX 5060 Ti shown as the RTX 5050 it replaced): cards Windows still remembers but that aren't in the PC are left out.
- Setup always installs the newest OptiShade: when a newer version than the Setup's own is released, it downloads that one (checked against GitHub, as updates are) and installs it, so there's nothing to update straight after installing. Without a connection it installs its own version.
- Patch notes after an update: the first time OptiShade opens after an update, it shows what's new (once, whether it updated itself or was installed over the old version). Tick Don't show again until the next update to hide them; Updates > What's new opens them any time.
- Fixed Add doing nothing for an included look (Fusion Cinema) in some games: a copy you deleted comes back, and a copy of your own under the same name is backed up and put back when the look is removed.
- The Troubleshooter shows what it found in the window instead of saving a text file. To get help, press Send logs: it sends the findings together with your logs.
- FS24 Native Tonemapper by Lupo on the Add-ons page too.
- NVIDIA Smooth Motion: when it's on for a game you install OptiShade into, OptiShade asks whether to turn it off for that game only (your other games keep their setting). Removing OptiShade offers to turn it back on.
- The Smooth Motion notices now also name RTX HDR and RTX Dynamic Vibrance, which stop OptiShade's frame generation and menu the same way.
- The Troubleshooter checks for more things you can fix yourself: VSync forced on in the NVIDIA driver, half-rate VSync with frame generation, an HDR game with looks set up for SDR, the game's DLSS failing every frame, and Nahimic or other programs hooked into the game. Reports name your graphics driver, and say when graphics memory kept climbing over a long session (the menu notes it every five minutes).
- FS24 Native Tonemapper: removing it also removes its settings file when OptiShade made it and you never changed it; when its shaders can't be prepared at install, it says it's installed and that Play prepares them.
- Update all on the Updates page: with a new OptiShade and component updates, OptiShade closes, updates, opens again and then updates the components by itself; a new OptiShade alone closes, updates and opens again; components alone update while it stays open.
- Go back to an earlier version: Updates > Earlier versions lists the releases on GitHub older than yours. OptiShade switches to the one you pick, checked against GitHub's record, and stays on it until you update again.
- FS Studio Ozone in a loader's place: OptiShade now loads beside it by itself instead of asking you to choose.
- MSFS AutoFPS: the frame rate lock says when AutoFPS also limits the frame rate, so only one limit is used.
- GlassOut: pop-out panels stay untouched by OptiShade; the Troubleshooter says what to try if the sim freezes with GlassOut.
- Looks now work in HDR (HDR10, with the FS24 Native Tonemapper's HDR10 or the game's own, and scRGB HDR): the picture is made SDR-like for the look and turned back into HDR after it. Paper white and peak brightness can be matched in the Look editor (OptiShade HDR10 in).
- Snapshots in HDR: an SDR copy is saved beside the HDR picture, so it looks right wherever you share it.
- Microsoft Flight Simulator's extra views on other monitors get your look again. Pop-out panels (glass cockpits, including ones other tools stream) are still left alone.
- A notice in game when the game uses more graphics memory than Windows lets it have (textures then load late or the game stutters), with neural rendering off too.
- Frame generation now keeps your game feeling responsive. A high setting like 6x on a 60 Hz screen could leave the game running at just 10 real frames a second, so everything felt slow and laggy even though the counter looked smooth. If that happens for more than a few seconds, OptiShade lowers the setting once to one that suits your screen, and tells you. You can still pick any setting yourself on the Performance page, and it stays.
- OptiMFG turns itself off for the session when the game's own frame generation is on as well (two at once stutter), and says so.
- Fixed more crashes at start with some steering wheels plugged in (a wheel driver opening its device again inside the game's call).
- The Troubleshooter report lists each loader file beside the game and where it comes from, and includes the VATSIM traffic livery tool's settings and logs when it is on the PC.
- X-Plane 12: the X-Plane depth and motion part is ticked by itself at install (and added when an older install is updated, unless you unticked it). Using X-Plane's real depth and motion stays off until you turn it on (Performance > X-Plane, experimental): with frame generation, fast camera moves can still tear the aircraft's edges. Known: frame generation at 3x can tear the aircraft's edges in very fast camera moves even with it off; 2x helps. OptiMFG is ticked by itself in every game it can run in, X-Plane and DirectX 11 games included.
- X-Plane 12: DLAA (experimental, off until you turn it on). With X-Plane's own depth and motion in use, its scene is shifted by a fraction of a pixel each frame and DLSS is told how far, so it rebuilds fine detail at full resolution. Outside views for now; needs anti-aliasing (MSAA) off in X-Plane. Menu: Performance > X-Plane.
- FS24 Native Tonemapper: after a Microsoft Flight Simulator 2024 update, its card on the Components and Add-ons pages says its shaders are out of date, with a Prepare shaders again button (Play still does it by itself before the sim starts).
- X-Plane 12: Watch X-Plane's FSR step (experimental, off until you turn it on, Performance > X-Plane). It only looks: it notes where X-Plane upscales its picture with FSR, the first step towards DLSS Quality, Balanced and Performance in X-Plane.
- Joystick, throttle and controller buttons can be used as OptiShade shortcuts: press Change on the Keys page, then the button.
- FSR version picker on the Performance page while FSR is in use, so AMD Radeon RX 9000 owners can pick FSR 4.
- AMD and Intel cards: a switch on the Performance page (Fusion Engine card) to stop showing the game an NVIDIA card, so it offers its own options such as FSR 4. Save settings and start the game again to use it.
- DLSS files another tool swapped (DLSS Swapper): the install review offers to set them aside with their backups, like another mod's files, and put the game's own DLSS back. Removing OptiShade puts everything back as it was.
- Fixed the FS24 Native Tonemapper and other choices made in the install review not reaching the installer.
- A colour-grading mod in one of the files OptiShade loads through is recognised and named, and can be set aside like other mods.
- The Troubleshooter says when a second game window (a pop-out panel) stopped frame generation and no longer flags the game's harmless DirectInput messages.
- Repeated messages from the game's Streamline are written to the log once every 30 seconds instead of every frame.
- Fixed Microsoft Flight Simulator 2024 crashing while it loads on PCs where a controller's software opens DirectInput again while its device is being opened: Image Effects no longer follows that loop until the game runs out of memory for it.
- The neural rendering model shows as in the game when an earlier install had already left the very same file there.
- AtmosphereMod and GlassFix: adding them to a game now gets their newest release, not the one OptiShade was made with.
- AtmosphereMod 0.10 is set up the way its own installer does it, including its new cloud shader sets.
- AtmosphereMod's shaders are built again when its own installer has changed them since OptiShade built them, so the add-on and its shaders always match.
- AtmosphereMod moves out of the RenoDX HDR mod's way (register space 51) when that mod is in the game, as its own installer does.
- The OptiMFG page shows the game and displayed frame rates on every route: when OptiMFG doesn't measure them, OptiShade's own count of game frames and frames shown is used.
- The launcher no longer freezes while it lets a game write its OptiShade folder (games under Program Files).
- An update with nothing to change says Up to date instead of looking stuck.
- Sending logs needs a short description of what happened (at least 20 characters), so the team knows what to look for.
- An OptiShade Discord button on Home, next to Buy me a coffee.
- The Help page says what is sent and when: logs and suggestions go only when you press Send.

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
