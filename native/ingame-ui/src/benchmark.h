// Best settings for this PC: measures the game with neural rendering off, then tries the model's settings from the
// best looking to the lightest and stops at the first one that fits the player's goal. Runs in the game with the menu
// closed, started from the Neural rendering page. Nothing is saved: the result is kept with Save settings (or the
// result's own Keep button) and can be undone, so a crash halfway leaves the player's own settings in the file.
#pragma once

#include <string>
#include <vector>

namespace optishade
{
#ifdef OPTISHADE_MENU_TEST
	extern double g_testClock; // how much faster than real time the measurements run
#endif
	struct Menu;
	class Host;
	class FusionLink;

	namespace bench
	{
		// Best look: the best picture that costs at most about a third of the frame rate. Balanced: at most a fifth, with
		// graphics memory to spare. Light: the least power (then memory) that still looks good (model at 67% or more).
		enum class Goal { look = 0, balanced = 1, light = 2 };

		struct Candidate
		{
			int passes = 1;
			float scale = 1.0f;     // the model's resolution
			bool half = false;      // every second frame
			bool before = false;    // before upscaling, on the game's render resolution
			bool turns = false;     // passes take turns, one a frame
			bool measured = false;
			bool usable = true;     // false: it couldn't run here (every second frame not in use, model not running)
			bool fits = true;       // within the graphics memory Windows allows
			float realMs = 0.0f;    // a game frame (before frame generation)
			float modelMs = 0.0f;   // the model's own GPU time
			int watts = -1;         // the graphics card's power, -1 when it can't be read
			int memMb = -1;         // graphics memory the game uses, -1 when it can't be read
		};

		// The player's settings before the run, put back on cancel or Undo.
		struct Before
		{
			bool enabled = true;
			int passes = 1;
			float scale = 1.0f;
			bool scaleAuto = false; // the model's size was Automatic
			std::string half, before, turns, coolTarget, memGuard;
			bool vsync = false;     // V-Sync was on: off while it measures, or every result is the screen's refresh rate
		};

		struct Result
		{
			bool done = false;      // finished, and the chosen settings are on
			bool cancelled = false; // stopped; the player's settings are back
			bool kept = false;      // Keep (saved) or Undo pressed: the result card says so and offers nothing more
			std::string why;        // why it stopped, in the menu's language
			Goal goal = Goal::balanced;
			float baseMs = 0.0f;    // a game frame with neural rendering off
			int baseWatts = -1, baseMemMb = -1, budgetMb = -1;
			bool cpuBound = false;  // the full model cost (almost) no frames
			int chosen = -1;
			std::vector<Candidate> tried;
			Before before;
		};

		// Asked for from the menu: starts on the next update, once the menu has closed.
		void request(Goal goal);
		// Each frame, from Menu::update.
		void update(Menu &menu, Host &host);
		bool running();
		// 0..1 while running.
		float progress();
		// While it runs (menu closed): a card at the top of the screen with how far it is, so it never looks stuck.
		void draw_progress();
		const Result &result();
		// The result: kept (saved like Save settings) or undone (the player's settings back).
		void keep(Menu &menu, Host &host);
		void undo(const FusionLink &link);

		// The settings of a candidate, in words ("2 passes, full size, every second frame").
		std::string describe(const Candidate &candidate);
		// Frames a second for a frame time, rounded.
		int fps(float ms);
	}
}
