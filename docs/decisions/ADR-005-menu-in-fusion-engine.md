# ADR-005: The OptiShade menu is drawn by Fusion Engine

Date: 17 November 2026. Decided by the project owner.

## Decision

In Fusion Engine installs, OptiShade's in-game menu is drawn by Fusion Engine (the upscaling runtime) in place of its own menu, like the current release. Image Effects (the effects runtime, effect packs and looks) becomes an optional add-on. A game can run with DLSS 5, upscaling and OptiMFG only, with no effects runtime at all.

Effects-only installs (32-bit games, and games where Fusion Engine can't run) keep the menu as an effects runtime add-on. It's the same menu code and the same look; only the host differs.

## Why

- Fusion Engine owns the upscaler and DLSS 5 neural rendering, so its menu can offer the full neural rendering controls and presets directly.
- Not everyone wants the effects runtime in their game.
- One menu: the upscaler's own menu, splash and notices are hidden.

## Design

- `native/ingame-ui` is split into the **menu core** (pages, widgets, settings; ImGui only) and two **hosts**:
  - `host_fusion`: built as `OptiShadeMenu.dll`, against Fusion Engine's ImGui version. Fusion Engine loads it from the OptiShade folder (an OptiShade patch, kept small) and calls it each frame in place of its own main menu window. Fusion Engine keeps its input handling, menu key (set to OptiShade's) and rendering backends.
  - `host_effects`: the existing effects runtime add-on (`OptiShade.addon64/32`), used as the menu host only in effects-only installs.
- **Effects bridge:** when the effects runtime is present, the OptiShade add-on publishes a snapshot each frame (looks, effects, the values the Look editor shows) and applies requests from the menu (switch look, toggle an effect, change a value, save, snapshot, reload) inside its own runtime callbacks. The menu reaches it through one exported C function from the add-on. With no effects runtime, the Image effects pages say Image Effects isn't installed.
- **Neural rendering** controls read and write Fusion Engine's own settings (the `DlssNr` group) through a small control interface exported by the Fusion Engine patch.
- Snapshots: the menu skips drawing for the frame a snapshot is taken.

## Consequences

- Two builds of the menu (Fusion Engine host and effects host) from one source.
- Fusion Engine's own menu isn't shown in OptiShade installs. A diagnosis switch for it in OptiShade's settings is planned, not built.
- The installer can install Fusion Engine without the effects runtime.

## Status (17 Nov 2026)

Built and checked in the Fusion Engine test window (local, not yet in a game):

- `OptiShadeMenu.dll` is compiled against Fusion Engine's pinned UI library and shares its UI context; Fusion Engine patch 0003 loads it and draws it in place of its own menu. Fusion Engine's own shortcut is unbound (`ShortcutKey=-1`); OptiShade's key opens the menu.
- The OptiShade add-on serves the effects bridge; with Image Effects installed, the menu in Fusion Engine lists looks and edits effect settings through it, and the add-on draws nothing itself.
- Image Effects can be left out of a Fusion Engine install (DLSS 5 only: no effects runtime, add-on, packs or looks; `LoadReShade=false`).
- The menu's animations use the system clock, because Fusion Engine's UI clock doesn't advance at the game's frame rate.
