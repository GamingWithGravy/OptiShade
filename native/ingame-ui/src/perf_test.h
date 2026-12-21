// Performance tests that don't need neural rendering, on the Performance page:
//   Measure:  30 seconds of the game as it is (neural rendering off for the run), with the average and 1% low frame
//             rates, frame time, power and graphics memory. The last runs are kept side by side, so game settings can be
//             changed and compared.
//   Frame generation: tries each multiplier OptiShade can set here and picks the lowest that reaches the screen's
//             refresh rate (or the best one when none does). Nothing is saved until the result is kept.
//   Best settings (any card, without neural rendering): the frame generation multiplier where OptiShade can change it
//             live, then the frame rate lock (none, Match my screen, or a fixed game frame rate) that saves power or
//             steadies the frames without losing smoothness. Nothing is saved until the result is kept.
// Both run in the game with the menu closed, like Best settings for this PC, and stop if the menu opens.
#pragma once

#include <string>
#include <vector>

namespace optishade
{
	struct Menu;
	class Host;

	namespace perftest
	{
		enum class Kind { measure = 0, frames = 1, best = 2 };

		struct Measurement
		{
			std::string when;        // local time, "2026-12-20 15:41"
			float fps = 0.0f;        // frames shown a second, on average
			float low = 0.0f;        // 1% low: the frame rate of the slowest 1% of frames
			float frameMs = 0.0f;    // average time between frames shown
			float gameFps = 0.0f;    // the game's own frames a second (frames shown over frame generation's share)
			int shown = 1;           // frames shown for each game frame
			int watts = -1;          // graphics card power, -1 when it can't be read
			int vramMb = -1;         // graphics memory in use, -1 when it can't be read
		};

		struct FrameStep
		{
			int multiplier = 1;      // frames shown for each game frame asked for
			bool measured = false;
			float fps = 0.0f;        // frames shown a second
			float gameFps = 0.0f;
			float low = 0.0f;
			int watts = -1;
			int shown = 1;           // frames shown for each game frame, as counted at the screen
		};

		struct FrameResult
		{
			bool done = false;       // finished, the chosen multiplier is on
			bool cancelled = false;  // stopped; the player's setting is back
			bool kept = false;       // Keep or Back to mine pressed
			std::string why;
			int screen = 0;          // the screen's refresh rate
			int chosen = -1;         // index into steps
			std::vector<FrameStep> steps;
		};

		// One frame rate lock tried by Best settings.
		struct LockStep
		{
			int kind = 0;            // 0 no lock, 1 Match my screen, 2 a fixed game frame rate
			int fps = 0;             // the fixed lock
			bool measured = false;
			float fps_shown = 0.0f;  // frames shown a second
			float gameFps = 0.0f;
			float low = 0.0f;
			int watts = -1;
		};

		struct BestResult
		{
			bool done = false;       // finished, the chosen settings are on
			bool cancelled = false;  // stopped; the player's settings are back
			bool kept = false;       // Keep or Back to mine pressed
			std::string why;
			std::string note;        // what it couldn't tune here, in the menu's language
			int screen = 0;
			int multiplier = 0;      // the chosen frame generation multiplier, 0 when not tuned
			int chosenLock = -1;     // index into locks
			std::vector<LockStep> locks;
		};

		// Can the frame generation test run here (OptiMFG or OptiShade's frame generation that changes live)?
		bool frames_possible(Menu &menu, Host &host);
		// Can Best settings run here (OptiShade can set the frame rate lock, or frame generation live)?
		bool best_possible(Menu &menu, Host &host);
		void request(Kind kind);
		// Each frame, from Menu::update.
		void update(Menu &menu, Host &host);
		bool running();
		// While it runs (menu closed): a card at the top of the screen with how far it is.
		void draw_progress();
		const std::vector<Measurement> &measurements();
		void clear_measurements();
		const FrameResult &frame_result();
		void keep_frames(Menu &menu, Host &host);
		void undo_frames(Menu &menu, Host &host);
		const BestResult &best_result();
		void keep_best(Menu &menu, Host &host);
		void undo_best(Menu &menu, Host &host);
	}

	// The Performance page's card for both.
	void draw_perf_tests(Menu &menu, Host &host);
	// Best settings for this PC where neural rendering isn't running: frame generation and the frame rate lock.
	void draw_best_without_neural(Menu &menu, Host &host);
}
