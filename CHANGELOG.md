# Changes

## 1.0.161

- Fixed: with many effects installed, the game could stutter about once a second. It happened when two different effect files had the same name.
- Fixed: when two different effects had the same file name, one of them could be listed twice and the other could be missing.
- Large effect collections cost less on every frame.
- Fewer stutters from the power guard. When it makes the neural rendering model smaller or larger, OptiShade now keeps the other sizes ready while there is graphics memory to spare, so going back to one no longer holds a frame up. The first time each size is used still can.
- When the power guard has made the model smaller, it now gets its full size back sooner once the game has settled down.
- Best settings no longer counts the memory of the settings it tried before.
- Fixed: 0 on the number pad opened the in-game menu when Num Lock was off, because Windows then sends it as Insert. Press the real Insert key once and OptiShade can tell them apart. In games that only use Image Effects it still opens the menu.

## 1.0.160

- Each game's page has an Add-ons tab. Install, update or remove GlassFix, AtmosphereMod, FS24 Native Tonemapper, RainDropz and Evaporate there, or add your own add-on files.
- Advanced install can install Evaporate too. Tick it and accept its warning, and it goes in after everything else.
- Advanced install says which add-ons are already downloaded. OptiShade downloads the others when you install, so you don't need to visit another page first.
- Evaporate can be installed, updated and removed on the Add-ons page as well, and updated on the Updates page.

## 1.0.159

- In the in-game menu, the mouse wheel now always scrolls the page. Before, it changed a slider if the pointer was over one, which was easy to do without noticing. To change a slider with the wheel, hold Ctrl (add Shift for small steps).
- The in-game menu's scroll bar is wider and brighter, so it's easier to see and grab.
- Fixed: a game with OptiMFG could crash when another program's overlay, such as a plug-in's panel, closed. OptiShade took the overlay for the game's own picture.
- The Troubleshooter now says when GlassFix's jitter direction is flipped, which can make cockpit screens shake while GlassFix is on.
- The Troubleshooter now says when Fusion Engine can't get the game's picture while the game is still running, and names the program that got in the way when the log knows it.
- When a DirectX 11 game loses the graphics card, the log now says why in more cases.

## 1.0.158

- RainDropz 1.1.5 can be installed and updated to. OptiShade 1.0.157 refused it. RainDropz 1.1.5 also deletes older RainDropz files it finds in other copies of Microsoft Flight Simulator 2024 on your PC, and OptiShade says so before you install it.
- When OptiShade can't use a newer RainDropz yet, the Updates and Components pages now say so in plain words and name the version it uses.
- Add-ons you downloaded but haven't put in a game yet are now checked for updates when OptiShade opens too.

## 1.0.157

- Installing now starts with two buttons: Simple or Advanced. Simple puts in what OptiShade needs to run, picked for your graphics card, and starts straight away. Advanced opens a page with every component, add-on, look and effect to tick, with Install selected at the bottom. Effects are sorted into packs by author, a page at a time, with a search over all of them. Update or change has the same page behind its Advanced button, and it replaces Customise.
- Use your own presets, up to 10 at a time: drop preset files on the Advanced page's Looks tab, or browse for them. OptiShade ticks the effects they need, leaves the ones you already have alone, names any it can't find, and installs it all together. You can also drop presets on Your looks for a game that already has OptiShade.
- Every look now says how many effects it uses and how many will be added, before you install.
- Removing OptiShade from a game also removes the presets you added to it and the effects in your library that only that game used. Effects another game uses, ones you added yourself, and looks you saved or changed stay. Tick Keep settings to keep everything.
- Fixed: picking another look while updating a game didn't switch to it.
- GlassFix, AtmosphereMod and the tone mapper are now only added to a new game when you tick them under Advanced. Games that already have them keep them.
- OptiShade now gets the effects your looks are missing by itself: when you install or update, when you add a look, and when you press Play in the launcher. If one can't be downloaded, the game still starts and OptiShade says so. An effect you removed stays removed.
- Effects you add from the library no longer slow down the game's start. The ones your look doesn't use are listed on the Image effects page in game, with a search and a Load button on each.
- More options in the in-game menu for effects: Depth options (reversed, upside-down or logarithmic depth, and the far distance) on the Depth card, and the Advanced options some effects have, in the Look editor.
- Fixed: if you chose to keep your own effects mod (such as ReShade) and removed that mod later, OptiShade kept leaving its own Image Effects out of that game. It now sees the mod is gone, says so on the game's page, and Update puts Image Effects in.
- New Depth card in the in-game menu, on the Image effects page. Effects that use distance (depth of field, fog, ambient occlusion) need the game's depth image, and with a flat one they do nothing. The card says whether it works, and lets you change when it's copied or pick another depth image. Changes apply right away and are kept for that game. The check works in DirectX 11 and 12.
- Depth of field, fog and neural rendering without DLSS should now get the game's depth in games that wipe it before the effects run, which could leave them with a flat image. OptiShade notices the wipe and keeps the depth from just before it, with nothing to set. It should also stop going flat while the OptiShade menu or the FPS counter is showing. DirectX 11 and 12.
- The Troubleshooter says when the depth image was flat the last time the card checked it.
- OptiShade can now find 1,130 free effects for looks that need them, up from 521. Each one was downloaded and compiled before it went on the list, and each still comes from its author's own page.
- Fixed: effects listed twice and applied twice in the in-game menu, mostly after updating from an older OptiShade. If you have the same effect from two places, only one copy is used now. A look you adjusted while its effects were doubled may look weaker, so check its settings once.
- Fixed: effects from different authors that use a helper file with the same name could stop each other from working. Each effect now uses its own author's file first.
- Fixed: some effects were downloaded without all the files they need, or with one file overwriting another, and then didn't work.
- The licence now spells out which terms cover OptiShade's own changes to Image Effects and the neural rendering feed. Using OptiShade in your games is no different.
- New on the Components page for Microsoft Flight Simulator 2024: Evaporate by adhyanmavuri-tech, which keeps airport ground as wet as the real weather of the past days. You download it like any other component, and you're told about its risks before it's installed. You install, update and remove it on that page.
- New on the Components page for Microsoft Flight Simulator 2024: RainDropz by JJ, rain drops on the windshield that move with the wind and the wipers. OptiShade downloads it from JJ's own page when you add it, and you can remove it on the same page. When JJ publishes a newer version, OptiShade offers it: the download is checked, its shaders are built again from your sim, and if that fails the version you had is put back. Set Windshield Effects to Medium or High in the sim. It isn't for VR with OptiShade.
- The Components page is split in two: OptiShade components (what it comes with or needs), and third-party components (mods made by others). The big empty gaps in the cards are gone, and Options is above the buttons.
- The Updates and Add-ons pages now list every add-on: the tone mapper, RainDropz and Evaporate were missing. A newer tone mapper is offered under Your games like the other add-ons. The list of earlier OptiShade versions shows just the versions.
- GlassFix, AtmosphereMod, the tone mapper and other mods OptiShade doesn't make now say who made them, what their known limits are and where to get help.
- After adding the tone mapper, OptiShade tells you it starts on the sim's own look and where to press On. If its shaders couldn't be prepared when you press Play, the message now stays until you close it.
- OptiShade recognises Nusantara Cinema, and warns you before you turn off Image Effects or remove OptiShade, which it needs. In the in-game menu, the effects its camera controls are greyed out and say so, and Performance mode says that it stops the focus from moving.
- New: choose which pop-ups show while you play: all, important only or none. Set it for every game in the launcher's Settings, or for one game in the in-game Settings.
- When Microsoft Defender removes or flags a file, Help, installs and Setup now say which file it was, whose it is (OptiShade's or another maker's), what Defender called it and what to do.
- Fixed a cause of crashes in games that show more than one window (extra views on other displays, for example) while the OptiShade menu or the FPS counter is showing.
- Microsoft Flight Simulator's extra views on other displays should now always be left alone. Until now that only worked for views smaller than the sim's own window; one of the same size still got a full copy of your look.
- The power guard should now also work in Microsoft Flight Simulator 2024 on a monitor when a headset's software is running. It used to count the sim as in VR, and then never held frames back.
- Fixed: with TAA, neural rendering could run on only every second or third real frame, because some frames were counted twice. That could make its detail wobble, mostly with Reflex off or with frame generation made by OptiShade. If this affected you, neural rendering now uses more of your graphics card than before.
- Updating a game no longer clears the tone mapper's prepared shaders and its log when the tone mapper itself didn't change. If Windows won't let it write in the game's folder, OptiShade now says so instead of leaving it half set up.
- The Troubleshooter now sorts what it finds: OptiShade's own problems first, then other makers' mods with who to ask, then the game and your PC. It also names a game that stopped showing frames, a graphics card that stopped responding, graphics memory over the limit, and another program that kept the menu from showing.
- The Troubleshooter no longer reports DLSS Swapper backups that Update can't do anything about, or harmless lines in the logs.
- New: stay on an earlier version of GlassFix or AtmosphereMod. Press Choose a version on its card on the Components page. OptiShade keeps that version in every game and offers no updates for it until you choose Newest again. An older version may not work with the newest sim update.
- Easier to read: the launcher's smallest text is bigger, Text size in its Settings goes up to 200%, and there is a new High contrast switch for brighter text and clearer edges. The in-game menu has its own High contrast switch in its Settings.
- Fixed: with Text size above 100%, the bottom of the launcher was cut off.
- The licence now spells out what isn't allowed when it comes to reverse engineering OptiShade. Your rights under the law, and the open-source licences of parts such as Fusion Engine, stay as they are.
- OptiShade's source is now private. Fusion Engine is the exception: its licence (GPL-3.0) asks for its source, so that comes as a separate file with each release. You don't need it to use OptiShade.

## 1.0.156

- The in-game menu tells you when a new OptiShade is out: a minute after a game starts it checks once, shows a short notice once for each version, and Home keeps a reminder until you update. It only reads the newest version's number from OptiShade's GitHub page: nothing about you or your PC is sent, and nothing is downloaded or changed while you play. It follows the launcher's Look for updates setting, and Notices while you play turns the pop-up off.
- It also tells you when OptiShade was updated but this game still has the older files, so you know to press Update for it in the Library.
- RTX 20 and 30 cards: the OptiMFG multiplier you pick in the in-game menu should now apply straight away, as it does on RTX 40 and 50, instead of at the next game start. Follow game leaves it to the game's own setting. Only going above 4x for the first time needs one restart. Press Update for the game once to get this.

## 1.0.155

- OptiMFG no longer changes the multiplier by itself. A new switch under the multipliers, Adjust OptiMFG automatically (on the Home and Performance pages, off by default), lets it: with it on, OptiShade lowers the multiplier when it makes more frames than your screen can show, or when the game has too few real frames for it. Follow game is always left alone.
- V-Sync is back: Follow game, On or Off, with a sync interval, on the Performance page. It should work in DirectX 11 and 12 games, and in X-Plane 12 while its frame generation is on.
- Fixed games staying on XeSS after their DLSS failed once: the switch to XeSS was meant for that session only, but could be saved. Press Update for the game once to go back to DLSS.
- Added a Christmas theme for the launcher: lights, falling snow and ornaments, a sleigh on Home that flies along as you scroll, and Christmas colours over your own theme. Turn it off under Settings > Appearance; it ends by itself after 6 January.
- Fixed: in the Pearl theme, a game without a cover picture showed its name in dark text on a dark background.
- Removing OptiShade now takes everything it made with it. Left behind until now: the glass cockpit fix's logs, the benchmark's and crash recorder's files, half-copied files of an install that was cut off, the tone mapper's settings after an update when you never changed them, AtmosphereMod's shaders when you used the uninstaller, and an empty AtmosphereMod folder in your Community folder. Taking out one part clears its files and logs too, but keeps its settings in case you put it back. Your own looks and snapshots stay.
- If another effects mod (such as a ReShade from another add-on's installer) starts first, OptiShade's Image Effects can't run. The game's page, the in-game menu and the Troubleshooter now say so, and the game's page has a Set aside button that moves that one file out of the way. It goes back when you remove OptiShade.
- If the tone mapper can't be removed from a game, OptiShade now says so and why, and its tablet app also goes when you deleted the game first.
- Hard-edged patches in the sky at dusk, seen from a dark cockpit with neural rendering on, should no longer show.
- The Performance page's Game frame rate no longer counts generated frames as the game's own, and Displayed frame rate no longer shows too many. Performance tests now also count generated frames in Microsoft Flight Simulator 2020 with the newer frame generation.

## 1.0.154

- Neural rendering should no longer be held back in daylight from a dark cockpit: the dark scene protection could take it for night.
- The FPS counter should now count generated frames where OptiMFG uses NVIDIA's newer version, such as in Microsoft Flight Simulator 2020. It showed the same number at 2x, 3x and up.
- Added Number only for the FPS counter: just the number, with no "FPS" text or frame time. It's in the in-game menu under Monitoring.
- Image Effects should now start in Microsoft Flight Simulator 2020 with OptiMFG on (RTX 40 and 50 cards in DirectX 12), so your looks, and neural rendering in the menus, run together with 3x to 6x. Press Update for the game once. If frame generation gives trouble after this, remove Image Effects from the game on the Components page.
- The Troubleshooter says more about why Image Effects couldn't start in a game.

## 1.0.151

A few things slipped past when releasing, here is a quick hotfix with the rest, merry Christmas, see you after the holidays.

- Fixed in-game notices going away before you could read them: the longer the text, the longer it stays.
- Fixed notices that couldn't be turned off: Settings > When the game starts > Notices while you play. Messages about something you just did, such as a saved snapshot, still show.
- Fixed the graphics memory notice showing in games that run fine: it's shorter, shows at most once a session, and only when the game is clearly over its limit.
- Fixed hidden games having no way back: open Hidden games at the bottom of the Library, or add the game again.
- Fixed the Troubleshooter saying a game shows HDR when it runs in SDR, as in Microsoft Flight Simulator.

## 1.0.150

- Fixed Microsoft Flight Simulator 2024 crashing with add-ons that read controllers themselves, such as ChasePlane: Image Effects and Fusion Engine no longer pass the controller's input back and forth until the game runs out of memory.
- Fixed Microsoft Flight Simulator 2024 freezing (the graphics card stopped responding) a few seconds after it opened its extra views on other displays: since 1.0.149 those views got your look too, a full copy of it for each. They're left alone again, as in 1.0.148.
- RTX 20 and 30 cards: the frame generation package is updated to the author's newest release, which hooks NVIDIA's frame generation more reliably next to other loaders and the newest Streamline. If the game still doesn't offer DLSS Frame Generation, your report now includes the package's own log, and the Troubleshooter says what it found (another frame generation mod, GPU scheduling off).
- RTX 20 and 30 cards: OptiMFG is one component on every card. Its RTX 20/30 engine is part of OptiMFG (the same OptiMFG card on the Components page, the same install and updates), and the menu calls it OptiMFG everywhere.
- RTX 20 and 30 cards: OptiMFG puts NVIDIA's newer frame generation file beside the game's EXE, in place of an older one the game came with (it's backed up and put back if you remove OptiShade). With the older file the game offered no DLSS Frame Generation. Press Update in the Library once to get it; it no longer stops at the game's own file.
- Fixed the menu saying "OptiMFG waiting to start" on RTX 20 and 30 cards: it now always recognises OptiMFG's RTX 20/30 engine, also after a setting was changed.
- RTX 20 and 30 cards: the OptiMFG quick control on the menu's Home page now picks the multiplier (2x to 6x) too; it showed the RTX 40/50 controls, stuck at 2x. The game's own menu still only offers 2x on these cards: that's normal.
- Fixed a crash to a black screen when turning the game's frame generation on or off with Image Effects on (the menu still used the effects after the game had replaced them).
- Fixed the glass cockpit fix's green tint switch in the menu doing nothing.
- Microsoft Flight Simulator 2020 in DirectX 11: fixed neural rendering dropping the game to a few frames a second on some PCs (the newest NVIDIA driver refused the usual way of sharing the picture). It now uses another way, and if neural rendering still can't run it switches itself off for that session so the game runs normally.
- Microsoft Flight Simulator 2020: fixed a cause of the graphics card stopping as the flight loads with OptiMFG on (when the sim's DLSS starts). 1.0.149 fixed the crash at that moment; the same mistake in a second place could still stop the card.
- Microsoft Flight Simulator 2020 with RTX 40 and 50 cards: fixed Image Effects not starting when OptiMFG makes the frame generation, which left the game with no looks and no neural rendering.
- Microsoft Flight Simulator 2020 in DirectX 11: the menu says that frame generation only works in DirectX 12, whatever the sim's own switch shows. Before, it asked you to turn on a switch that was already on.
- Microsoft Flight Simulator 2020 with RTX 40 and 50 cards: when the newer frame generation OptiShade uses for 3x and up can't be loaded, the menu and the Troubleshooter say so. Before, the menu said the game tops out at 2x.
- The menu no longer says Image Effects isn't installed when it is installed but didn't start: it says so, and what to do.
- Components page: choose a game at the top, and every component shows whether it's downloaded to this PC and whether it's installed in that game. Install, update or remove it in the game right there, or tick several and do them together, after the usual review of every file.
- A component that is only downloaded now says "Downloaded, not installed", and OptiShade offers to install it in your game after the download. Downloading on its own never put it in a game.
- A game's own Components tab lists what is in that game and opens the Components page for it, so there's one place to change components.
- Games that use Vulkan (Red Dead Redemption 2, for example): fixed neural rendering not starting on cards where NVIDIA's driver doesn't start the model itself (RTX 20, 30 and 40). OptiShade now runs the model directly there, as it already did in DirectX 12.
- OptiShade follows your graphics card: with an AMD or Intel card the launcher and the in-game menu leave out the NVIDIA-only options (DLSS files, neural rendering, NVIDIA driver settings) and show your card's own instead. Only the dedicated card counts, never the processor's own graphics. Games already set up get the new menu after an update.
- New AMD options page in the launcher (Intel options on Intel cards): for each game, choose FSR or XeSS and whether the game is shown an NVIDIA card, and see when the XeSS and FSR files are missing. In the game, upscaling comes first on the menu's Performance page.
- FS24 Native Tonemapper: its EFB tablet app goes in with it whenever your Community folder can be found. Adding the tone mapper as a single file under Your own add-ons left the app, its settings and its tools out; press Update for the game and OptiShade installs the complete release instead. If the folder can't be found, OptiShade now says so, and the Troubleshooter tells you when the tablet app is missing.
- Fixed Check files > Repair taking out an FS24 Native Tonemapper that was added as a single file.
- Fixed "Block NVIDIA Smooth Motion", in Driver settings and in the offer when you install or update: it said it was blocked, but nothing changed. Smooth Motion with OptiShade can leave the screen black while the sound plays. If you blocked it before, check Driver settings for that game and save it again.
- Menu: Revert now puts the neural rendering model's size back to Automatic when that's what you had, and each brightness setting back to its own value. Best settings and Undo keep Automatic too.
- Menu: a number typed for the menu's opacity, the size of the FPS readout or a GlassFix slider stays within the slider's range (a very low number made the menu almost invisible).
- The launcher says so when a setting couldn't be saved.
- The Troubleshooter no longer says FS24 Native Tonemapper's shaders are for an older sim version when they're up to date.
- Fixed a crash as the game starts, seen in Microsoft Flight Simulator 2024 on an AMD card (it can happen on any card): when two parts of the game loaded at the same moment, Fusion Engine could end up calling itself without end. The Troubleshooter recognises this crash from older versions.
- An AtmosphereMod you installed yourself, with its own installer or from flightsim.to, now runs beside OptiShade with its own settings. Before, OptiShade didn't load it.
- Add-ons for Microsoft Flight Simulator 2024 that you installed yourself are recognised: the Components page, the install review and the Troubleshooter say they're detected but not installed by OptiShade, and whether there's anything to do. If AtmosphereMod's tablet app is there but the add-on itself isn't, it says that too.
- Files from a folder another upscaler mod left behind are no longer used in place of the game's own FSR files.
- The Troubleshooter names two more causes: part of the NVIDIA driver missing (the game then has no DLSS and neural rendering can't start), and a game that froze at the very start before any picture. After such a freeze, Play offers to start the game once without OptiShade.
- Troubleshooter: a crash in OptiShade's own file in an Xbox game is no longer called a crash in a Windows file.
- FS24 Native Tonemapper is downloaded and kept on your PC like the other components, so it can be downloaded, updated and removed from its card.
- Microsoft Flight Simulator 2024 added by hand from another file in its folder is now recognised for GlassFix, AtmosphereMod and FS24 Native Tonemapper (it said to install OptiShade in the sim first).
- Fixed a log that could grow by hundreds of megabytes on long flights with some aircraft: a repeated warning from Image Effects is now written once.
- The Troubleshooter reads the game's crash dumps and says whose file the crash was in, and tells you when it's a crash a newer OptiShade already fixes. It also says when Image Effects didn't take the game's picture at the last start (no looks, no neural rendering), and what was in between.
- Fixed neural rendering keeping graphics memory it no longer needed: each time its model was made again (a new size, style or pass, also by the power guard on its own), some games kept the old one in memory until they closed, so the frame rate could drop the longer you played.
- Fixed neural rendering staying in graphics memory until you closed the game after you turned it off, or after the game switched to its own upscaler (about 580 MB at 1440p). It's now given back after 20 seconds.
- Fixed graphics memory going up when you turned neural rendering off in games without DLSS of their own (about 475 MB at 1440p).
- The Troubleshooter no longer says graphics memory kept climbing when it only rose while the game loaded.
- Neural rendering makes an extra pass only when your card has graphics memory for it: on a 16 GB card, two or three passes could take the game to its limit and leave it slow until a restart. The menu says when passes are held back (Memory guard, on by default).
- X-Plane 12: with "Use X-Plane's depth and motion" on, frame generation now follows your head's turn in the cockpit, so instruments and labels should smear less when you look around, with neural rendering on or off. Before, it got only an estimate or no motion at all in there. Outside views are unchanged.
- The frame rate lock is right at every frame generation multiplier. In X-Plane 12 a 30 FPS lock with 3x held the sim at 15 frames a second, and Match my screen let more frames through than the screen can show at 3x and up.
- The Troubleshooter names the program when the game crashed in its overlay (ASUS GPU Tweak III, for example), and tells you when a game still has older OptiShade files than the launcher, so it needs Update.
- The Troubleshooter no longer repeats an RTX 20/30 frame generation finding from an earlier game start, or counts Fusion Engine as another frame generation mod.
- Logs are sent to the OptiShade team only through Help > Send logs: the option to save a copy as a zip is gone, so reports always arrive whole with their number.
- Setup no longer fails when an antivirus removes OptiShade's NVIDIA settings helper: OptiShade installs without it, and Setup says how to add it back (only Driver settings need it).

## 1.0.149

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

## 1.0.148

- Fixed Setup stopping on "Getting Setup ready…" for anyone whose Windows user folder has a short name (long names, spaces or non-English letters): Setup didn't recognise its own window and ignored it. The launcher and uninstaller had the same check and are fixed too.
- Fixed Setup getting stuck on "Getting Setup ready…" when the old OptiShade had been in games on a drive that's no longer there or asleep (a network drive or an unplugged disk). Setup now looks for the old version separately and never waits on those drives.

## 1.0.147

- Setup no longer gets stuck replacing an older OptiShade that is still running in the background: a new "Close it for me" button closes it for you.
- Setup no longer waits on a slow or sleeping drive while it looks for an older OptiShade: after 15 seconds you can carry on, and a game it couldn't check is replaced later from OptiShade.
- Setup installs into its usual folder even when an earlier OptiShade 1.0 left files or empty folders there, instead of stopping at "That folder isn't empty".
- Setup keeps a log (Setup.log), sent with your logs from the Troubleshooter, so a problem with it can be looked into.

## 1.0.146

OptiShade 1.0 is a complete rebuild of the app. Same idea, made faster, safer with your game files and much easier to use.

- A new launcher that finds your games, shows every file before anything changes, and puts your game back exactly as it was when you remove OptiShade.
- A new in-game menu with looks, the Look editor, effects, upscaling, neural rendering, frame generation and a hardware monitor.
- Fusion Engine for DLSS, FSR and XeSS in DirectX 11, DirectX 12 and Vulkan games, and OptiMFG for multi frame generation.
- One shared library for effect files, so you only get what your looks need.
- Offline-only installs for games whose anti-cheat can be left out of single player.
- It updates itself from now on. This is the last time you'll need to download it.
