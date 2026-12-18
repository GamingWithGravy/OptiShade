'use strict';

// Names this version of OptiShade uses on a PC. They differ from the current
// public release's (which uses "OptiShade" for its folders, shortcuts and
// Apps & features entry), so both can be installed side by side and removing
// one never touches the other.

module.exports = Object.freeze({
  displayName: 'OptiShade 1.0',
  folderName: 'OptiShade 1.0',          // %LOCALAPPDATA%\Programs\<this> and %LOCALAPPDATA%\<this>
  registryKeyName: 'OptiShade-1.0',     // HKCU\...\Uninstall\<this>
  shortcutName: 'OptiShade 1.0.lnk',
  startMenuFolder: 'OptiShade 1.0',     // Start menu\Programs\<this>
  uninstallShortcutName: 'Uninstall OptiShade 1.0.lnk',
});
