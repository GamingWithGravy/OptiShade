# Game preflight V1

## Scope and state

This module is a bounded read-only preflight adapter for Flight Simulator 2024. It retains one in-memory install-scope selection for the launcher session. The native picker asks the user to select the exact `Community2024` package root; a different leaf name is rejected without filesystem access. Selecting the folder records its normalized absolute path but performs no filesystem read. The user must then review the exact path and explicitly choose **Inspect package root — read-only**.

After confirmation, the service canonicalizes the selected directory using the install-core path guard and reads only its immediate package names and entry types. It does not recurse, open files, read the simulator configuration, probe processes, inspect other paths, or write to the selected folder. The report labels the folder as a user-selected target, not proof of game identity or runtime compatibility.

The user may separately enter the installed version, storefront, and where they read the version. These notes stay in memory for the launcher session, are labeled user-provided and unverified, and cause no file access. Selecting a different folder or clearing the selection clears the notes. They do not unlock installation.

## Evidence and fail-closed behavior

- `Community2024` is the only supported target leaf for this 2024-specific preflight. The selected path remains user-provided and is not inferred from the Xbox app storefront.
- `Official`, `Official2020`, `Official2024`, and `StreamedPackages` are not accepted as targets; the installer will never propose them.
- A folder name does not confirm the installed game build, runtime API, graphics route, GPU, or component compatibility.
- Installation remains blocked until an approved rebuild package, license/provenance evidence, supported build, and graphics route are established.
- Selection is in-memory only and is cleared when the app exits or the user clears it.

Microsoft's current Flight Simulator documentation describes `Community` and `Community2024` package folders, and notes that the package root can be customized through the simulator's `UserCfg.opt`. V1 does not search outside the exact folder selected by the user or read that configuration automatically. See [Microsoft Flight Simulator VFS information](https://docs.flightsimulator.com/msfs2024/retail/devmode/menus/tools_info/virtual-file-system/virtual-file-system-information/) and [official third-party add-on guidance](https://flightsimulator.zendesk.com/hc/en-us/articles/17046732768796-3rd-party-add-ons-and-Community-folder).

## IPC boundary

The renderer has four fixed operations: select the package root through the native main-process picker, inspect the selected root after an explicit confirmation, record limited user-provided build notes, and clear the in-memory selection. The renderer never supplies a path to the inspection call. The path shown after selection is the one returned by the native picker; the inspection report shows the canonical path that was checked.

## Limitations

V1 does not confirm package layout as a complete game identity, determine installed build/API, generate an install plan, acquire a runtime package, or write to a real game. A finite real install proposal requires an approved component manifest, supported integration evidence, and exact user review of the final package-level plan.
