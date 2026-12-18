// Looks (saved effect presets), look hot-swap and snapshots.
#pragma once

#include "fusion_link.h"
#include "imgui_api.h"
#include "effects.h"
#include <chrono>
#include <filesystem>
#include <vector>

namespace optishade
{
	struct Menu;

	std::filesystem::path current_look(Effects &effects);
	// The folder looks are saved in: beside the current look, or OptiShade\Looks.
	std::filesystem::path looks_folder(const Menu &menu, Effects &effects);
	// Every look in the folder and its sub-folders, sorted by name.
	std::vector<std::filesystem::path> list_looks(const std::filesystem::path &folder);
	bool same_look(const std::filesystem::path &a, const std::filesystem::path &b);
	// A name that can be a look's file name (not empty, no \ / : * ? " < > |).
	bool valid_file_name(const char *name);
	// Name shown for a look: its path inside the looks folder, without ".ini".
	std::string look_label(const std::filesystem::path &look, const std::filesystem::path &folder);

	// Switch to another look. With unsaved edits the menu asks first: Save and
	// switch, Discard and switch, or Keep editing. `notice` is shown once it switches.
	void switch_look(Menu &menu, Effects &effects, const std::filesystem::path &target, const std::string &notice = {});
	// The unsaved-changes question, drawn inside the menu window.
	void draw_look_prompt(Menu &menu, Effects &effects);

	// What is on now as a new look. Says so when there is one of that name already. True when it was asked for.
	bool save_as_new(Menu &menu, Effects &effects, const std::filesystem::path &folder);

	// Switch between the two hot-swap looks. Explains in a notice when it can't.
	void swap_looks(Menu &menu, Effects &effects);

	// Snapshot of the game with effects applied, without the menu. Taken by the
	// effects runtime through the bridge; the menu hides itself until it's done.
	// While frame generation adds neural rendering after the effects runtime has seen
	// the frame, Fusion Engine takes it instead, so neural rendering is in it.
	class Snapshot
	{
	public:
		void request(Effects &effects, const FusionLink *link = nullptr);
		bool busy() const { return _waiting; }
		// Once per frame: reports the result, or a snapshot that never arrived.
		void update(Effects &effects, const FusionLink *link = nullptr);

	private:
		bool _waiting = false;
		bool _byFusion = false;
		unsigned int _sequence = 0;
		std::chrono::steady_clock::time_point _started;
	};
}
