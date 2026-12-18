# Replacing an older OptiShade, and the blockers that are gone

## Older releases

`packages/previous-release` finds the public release (its launcher, data, shortcuts, Apps & features entry, start-with-Windows
setting and every game in its records) and replaces it. Setup does this before it installs anything; the launcher does it for
one game at a time ("Replace the older OptiShade"). The names it looks for are match data in `data/old-release.json`.

- Finding only reads. Replacing carries out exactly the list that was shown, or says it changed.
- The game's own files it backed up go back (hash checked), and other mods it moved aside.
- Looks go to `OptiShade\Looks`, snapshots to `OptiShade\Snapshots`, added or edited effects to the shared library.
- A loader that another mod replaced since is left alone. Linked folders are never followed.
- Files are first moved into one holding folder inside the game. Anything going wrong moves them all back; a crash or power cut
  is undone at the next start.
- Records of games that couldn't be replaced yet (drive not connected, game running) stay, so it can be finished later.
- Not touched: crash-dump settings the old release made under HKLM, `OptiShade-Recovery`, portable copies of the old launcher.

## Live-release blockers and what 1.0 does instead

| Live release stopped because | 1.0 |
| --- | --- |
| One of its own files had changed, or its record was missing or damaged | Damaged records are set aside; its own files are taken over, copies kept |
| Antivirus held a file for a moment | Waits it out (about 2 seconds), then says which file |
| Antivirus removed a file after install | Checked again before "installed" is shown; a core file undoes the install and says where to allow it |
| A component download failed | That part is skipped or left as it was; the rest is installed and the part is named |
| Another mod's DLL was in the way | Offered to be set aside, put back on uninstall |
| Game under Program Files | Said in the review, with Restart as administrator |
| A game's drive missing, or the game deleted | Other games carry on; a deleted game's record is dropped |
| A failed update left a mix of versions | Every new file is checked first; all are swapped or none |
| Two copies of the launcher at once | One at a time; the uninstaller asks the open one to close |
| Start-up update checks, tray, start with Windows | No tray and nothing with Windows. One look for updates when the launcher opens (Settings turns it off) and the Update Manager's Check button; none in the background or in game |
