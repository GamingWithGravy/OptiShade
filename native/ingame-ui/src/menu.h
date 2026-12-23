// The OptiShade in-game menu: one window with a header, a page list with
// setting search, the selected page and a short footer.
#pragma once

#include "imgui_api.h"
#include "failures.h"
#include "host.h"
#include "looks.h"
#include "optimfg.h"
#include "settings.h"
#include "splash.h"
#include "toast.h"
#include "update_check.h"
#include <string>
#include <vector>

namespace optishade
{
	// Page ids are saved (last page), so new pages go on the end; the page list's order is in menu.cpp.
	enum Page : int { page_home = 0, page_effects, page_editor, page_performance, page_neural, page_settings, page_monitoring, page_cockpit, page_keybinds, page_count };

	struct Menu
	{
		Settings settings;
		Settings saved;               // the choices in the file: what Save settings last wrote
		std::string otherCard; // "AMD" or "Intel" when that is the dedicated card, else empty
		MfgLink mfg;
		Snapshot snapshot;
		Failures failures;            // effects that failed to compile, and the looks with them
		bool open = false;
		// The menu's font: null uses the host's current font (the effects runtime's Segoe UI);
		// in Fusion Engine it's Segoe UI added to Fusion Engine's atlas.
		ImFont *uiFont = nullptr;
		int page = page_home;

		// Navigation.
		char settingSearch[48] = {};
		char addonSearch[32] = {};    // filter for the Your add-ons list
		int shownPage = -1;           // page currently fading in
		float pageFade = 1.0f;        // 0..1 page entrance progress
		bool resetSize = false;       // put the window back to its default size

		// Image effects / Look editor state.
		char effectSearch[64] = {};
		std::string editorEffect;     // effect file shown in the Look editor
		std::string editorTechnique;  // and the technique picked in its list
		char editorFxSearch[64] = {};   // Look editor: find an effect
		char editorSetSearch[64] = {};  // Look editor: find a setting
		char lookSearch[64] = {};       // Look browser: find a look
		int editorFilter = 0;           // 0 all effects, 1 on in this look, 2 favourites
		bool lookChanged = false;     // unsaved edits in the current look
		char newLookName[64] = {};
		// A look switch waiting on the unsaved-changes question.
		std::filesystem::path pendingLook;
		std::string pendingNotice;

		// A newer OptiShade, or older OptiShade files in this game (Home names it).
		updates::State updateFound;

		// Shortcut being set in Settings: the key it will change, or null.
		MenuKey *capturingKey = nullptr;
		// The key just pressed to set a shortcut: no shortcut acts on it until it's let go, so setting the menu key
		// doesn't also close the menu.
		unsigned int heldAfterCapture = 0;

		void init(void *module);
		// Each frame, before drawing: shortcuts, key capture and snapshot results.
		// Returns true when the menu opened or closed.
		bool update(Host &host);
		// Inside the ImGui frame: the menu window (when open), then notices.
		void draw_window(Host &host);
		void draw_overlay();
		// The startup card (when the user hasn't turned it off): `heading` and what is running.
		void startup_notice(const char *heading, std::vector<splash::Line> lines);
		// Return true to stop the effects runtime's own menu from opening.
		bool block_stock_menu(bool opening) const { return opening && !settings.sharedEffects; }
		void go_to(int target);
		// Settings (not looks) that Save settings hasn't written yet: the menu's own and Fusion Engine's.
		bool settings_changed() const;
		void save_settings(Host &host);
		// The look on now, written by the effects runtime; checked until its file has changed.
		void save_look(Effects &effects);
		void revert_settings(Host &host);
		// The menu has closed: the look's changes are saved; unsaved settings are named.
		void closed(Host &host);
		// A notice about something the player didn't just do: not shown when they turned those off (Settings).
		void notice(toast::Kind kind, std::string title, std::string detail = {}) const
		{
			if (settings.ownNotices)
				toast::show(kind, std::move(title), std::move(detail));
		}
		// The menu's scale: the user's choice, or Auto from the game's resolution.
		float ui_scale() const;
		static float auto_scale();

	private:
		void handle_shortcuts(Host &host);
		void check_look_saved();
		std::filesystem::path savingLook;
		std::filesystem::file_time_type savingLookWas {};
		unsigned long long savingLookAt = 0;
		void remember_recent_look(Effects &effects);
		std::filesystem::path lastSeenLook;
		void capture_key(Host &host);
		void draw(Host &host);
		void draw_header(Host &host);
		void draw_sidebar(float footer);
		void draw_footer(Host &host);
		void draw_search_results();
	};

	// True on the frame the key (with exactly its modifiers) goes down.
	bool shortcut_pressed(Host &host, const MenuKey &key);
	// A sentence saying what already uses this key (in the menu's language), or null when it's free.
	const char *shortcut_clash(const Menu &menu, const MenuKey &key, const MenuKey *ignore);

	// Pages (page_*.cpp).
	void draw_home(Menu &menu, Host &host);
	void draw_performance(Menu &menu, Host &host);
	void draw_neural(Menu &menu, Host &host);
	// Best settings for this PC (the benchmark), on the Performance page: started by the player, in a flight.
	void draw_best_settings(Menu &menu, Host &host);
	void draw_effects(Menu &menu, Host &host);
	void draw_editor(Menu &menu, Host &host);
	void draw_settings(Menu &menu, Host &host);
	void draw_setting_presets(Menu &menu, Host &host);
	void draw_monitoring(Menu &menu, Host &host);
	void draw_keybinds(Menu &menu, Host &host);
	void draw_cockpit(Menu &menu, Host &host);
	// Glass cockpit applies to Microsoft Flight Simulator 2024 only.
	bool cockpit_available(const Settings &settings);
	// GlassFix by IFreemz is in this game (its page then shows under Your add-ons).
	bool glassfix_installed(const Settings &settings);
	bool atmosphere_installed(const Settings &settings);                    // page_cockpit.cpp

	// Controls shared between Home and their own pages.
	void look_picker(Menu &menu, Effects &effects);   // page_effects.cpp
	bool mfg_mode_control(Menu &menu, const FusionLink *link);
	// Frame generation as it runs now, on every route whose multiplier can change while the game runs.
	struct MfgFrames
	{
		bool engine = false;      // Fusion Engine makes the frames (its own multiplier), not OptiMFG
		bool followsGame = false; // the multiplier is the game's
		int multiplier = 0;
		double gameFps = 0.0, shownFps = 0.0;
	};
	// False when it isn't running, or its multiplier can't be changed.
	bool mfg_frames(Menu &menu, const FusionLink *link, MfgFrames &out);
	void no_effects_card(const Menu &menu);                                                         // page_effects.cpp                                      // page_performance.cpp
	// Frame generation made by Fusion Engine from the upscaler (XeSS): switched through its link.
	bool xess_route(const FusionLink *link);
	const char *mfg_summary(const MfgStatus &status, const FusionLink *link, int &tone);           // page_performance.cpp
	unsigned int compat_multiplier(const MfgStatus &status, const FusionLink *link);                 // page_performance.cpp: RTX 20/30, 0: as the game
	const char *headset_summary(Menu &menu, int &tone); // while VR runs, the headset's frames; else nullptr (page_performance.cpp)
	void neural_look_picker(const FusionLink &link);                        // page_neural.cpp
	std::string neural_summary(const FusionLink &link);                     // page_neural.cpp

	// Shared helpers.
		bool fusion_engine_loaded(const Settings &settings);
		// NVIDIA Smooth Motion (the driver's frame generation) is running: Fusion Engine stands aside for it.
		bool smooth_motion_on();
		// Fusion Engine's state in words when it isn't hosting the menu.
		const char *fusion_state(const Settings &settings);
	// A line in OptiShadeMenu.log (saves and their results), beside the menu's DLL.
	void menu_log(const char *text);
	constexpr const char *OPTISHADE_VERSION = "1.0";
}
