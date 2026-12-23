// OptiShade in-game menu settings, stored in the game's OptiShade\OptiShade.ini.
#pragma once

#include <filesystem>
#include <string>
#include <vector>

namespace optishade
{
	struct MenuKey
	{
		unsigned int vk = 0x2D; // Insert (0 = not assigned)
		bool ctrl = false;
		bool shift = false;
		bool alt = false;

		bool assigned() const { return vk != 0; }
		bool operator==(const MenuKey &other) const { return vk == other.vk && ctrl == other.ctrl && shift == other.shift && alt == other.alt; }
	};


	struct Settings
	{
		std::filesystem::path folder;  // the game's OptiShade folder
		std::filesystem::path ini;     // OptiShade.ini inside it (installer's)
		std::filesystem::path prefs;   // OptiShadePrefs.ini inside it (user's)
		std::filesystem::path exeDir;  // folder holding the game executable

		MenuKey key;
		bool customMenuKey = false;    // the user picked the menu key themselves
		MenuKey installedKey;          // the menu key chosen at install (OptiShade.ini)
		// A second way to open the menu if the main key clashes with the game (Ctrl+Shift+O).
		MenuKey recoveryKey = { 0x4F, true, true, false };
		MenuKey snapshotKey = { 0 };   // take a snapshot (not assigned until the user picks one)
		MenuKey swapKey = { 0 };       // swap between the two hot-swap looks
		// The release's other shortcuts, all unset until the user picks them.
		MenuKey fpsKey = { 0 };        // FPS counter on / off
		MenuKey fpsCycleKey = { 0 };   // hardware monitor detail: off, simple, normal, advanced
		MenuKey frameGenKey = { 0 };   // OptiMFG: follow the game / the last fixed multiplier
		MenuKey neuralKey = { 0 };     // neural rendering on / off
		MenuKey navigationKey = { 0 }; // menu navigation with the keyboard or a controller on / off
		bool keyboardNavigation = false;
		bool startupNotice = true;     // the card shown when the game starts
		bool ownNotices = true;        // notices OptiShade shows by itself while playing (Menu::notice)
		bool neuralAtStart = false;    // neural rendering switched on when the game starts ([Neural] StartOn; the launcher writes it too)
		bool screenCap = false;        // frames limited just under the screen's refresh rate ([Performance] ScreenCap)
		bool mfgAdjust = false;        // OptiShade may lower the frame generation multiplier by itself ([Performance] MfgAdjust)
		int fpsLock = 0;               // or a fixed frame rate limit, frames a second (0 = none; [Performance] FpsLock)
		// The two looks the hot-swap key switches between (full paths).
		std::filesystem::path swapLook1;
		std::filesystem::path swapLook2;
		bool sharedEffects = false;    // the user kept their own effects mod
		// The installer found no way to use neural rendering in this game.
		static inline bool neuralUnavailable = false;
		// The PC's dedicated card, as the launcher found it at the install: nvidia, amd, intel or empty.
		static inline std::string card;
		int accent = 0;                // index into the accent list
		float opacity = 0.97f;
		int lastPage = 0;
		// Menu size the user chose, in text-height units (0 = not set yet).
		float windowWidth = 0.0f;
		float windowHeight = 0.0f;
		// Monitoring overlay: FPS counter, hardware monitor level (0 off, 1 simple,
		// 2 normal, 3 advanced) and the corner it sits in (0 top left .. 3 bottom right).
		// Menu scale in percent (50..200), or 0 for Auto (follows the game's resolution).
		int uiScale = 0;
		// Look editor: the effects list's share of the width (or height when stacked).
		float editorSplit = 0.42f;
		// Favourite and recently used looks (full paths), and favourite effects ("Effect.fx/Technique").
		std::vector<std::wstring> favouriteLooks;
		std::vector<std::wstring> recentLooks;
		std::vector<std::string> favouriteEffects;
		bool fpsCounter = false;
		bool fpsOnly = false;          // the FPS counter without the frame time
		bool fpsNumber = false;        // just the number: no "FPS", no frame time
		int overlayBackground = 0;     // 0 solid, 1 see-through, 2 none (text only)
		int hardwareMonitor = 0;
		int overlayCorner = 0;         // 4: where the user dragged it (overlayX / overlayY)
		float overlayX = 0.02f, overlayY = 0.02f; // top-left of a dragged readout, as a share of the screen
		int overlayScale = 100;        // readout size in percent (60..250)

		void load(void *module);
		// Everything the user chose (Save settings).
		// False when the file couldn't be written; `why` says it.
		bool save(std::wstring &why) const;
		// What is kept without asking: the last page, favourites, recent looks and the editor's split.
		void remember() const;
		// The same choices, as far as Save settings is concerned.
		bool same_choices(const Settings &other) const;
		// Back to another set of choices, keeping what remember() keeps.
		void take_choices(const Settings &other);
	};

	std::string key_label(const MenuKey &key);
	std::wstring key_value(const MenuKey &key);
}
