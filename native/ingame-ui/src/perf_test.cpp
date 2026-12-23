// Performance tests that don't need neural rendering (see perf_test.h).
#include "perf_test.h"
#include "benchmark.h"
#include "menu.h"
#include "host.h"
#include "fusion_link.h"
#include "i18n.h"
#include "monitor.h"
#include "toast.h"
#include "widgets.h"

#include <windows.h>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <sstream>

namespace optishade::perftest
{
	namespace
	{
		std::string format(const char *pattern, ...)
		{
			va_list args;
			va_start(args, pattern);
			va_list again;
			va_copy(again, args);
			const int length = std::vsnprintf(nullptr, 0, pattern, args);
			va_end(args);
			std::string text(length > 0 ? static_cast<size_t>(length) : 0, '\0');
			if (length > 0)
				std::vsnprintf(text.data(), text.size() + 1, pattern, again);
			va_end(again);
			return text;
		}

		// Measure: settle, then measure for this long. Frame generation: each multiplier settles (the game makes its
		// frame generation again), then is measured.
		constexpr double MEASURE_SETTLE_S = 3.0, MEASURE_S = 30.0;
		constexpr double FRAMES_SETTLE_S = 4.0, FRAMES_S = 8.0;
		// A frame rate lock is applied within 3 seconds, then settles.
		constexpr double LOCK_SETTLE_S = 5.0, LOCK_S = 8.0;
		// Fixed locks Best settings can choose, as on the Performance page.
		constexpr int LOCKS[] = { 30, 40, 45, 50, 60, 72, 90, 100, 120, 144, 165 };
		// A pause this long is a loading screen, not a slow frame: the measuring starts again.
		constexpr double PAUSE_MS = 1000.0;
		// Runs kept side by side.
		constexpr size_t KEPT_RUNS = 6;

		enum class Phase { idle, measure, frames, lock };

		struct Run
		{
			Phase phase = Phase::idle;
			bool requested = false;
			Kind kind = Kind::measure;
			double phaseStart = 0.0;
			double last = 0.0;
			std::vector<float> frames;   // frame times in this window, ms
			double wattSum = 0.0;
			int wattSamples = 0;
			uint64_t vramMax = 0;
			int shownMax = 1;
			float addShown = 1.0f;   // frames shown for each one counted here (Fusion Engine's own NVIDIA frame generation)
			double nextSample = 0.0;
			// What the player had, put back afterwards.
			bool neuralWasOn = false;
			bool xess = false;
			std::string fgEnabled, fgMultiplier;
			bool vsyncWasOn = false; // V-Sync would hold every result at the screen's refresh rate
			MfgMode mfgMode = MfgMode::follow;
			unsigned int mfgMultiplier = 2, mfgTarget = 0;
			int step = 0;
			// Best settings: frame generation was changed (put back on cancel), and the player's frame rate lock.
			bool fgTouched = false;
			bool screenCap = false;
			int fpsLock = 0;
			int lockStep = 0;
		};

		Run g_run;
		std::vector<Measurement> g_measurements;
		bool g_loaded = false;
		std::filesystem::path g_file;
		FrameResult g_frames;
		BestResult g_best;

		double now()
		{
			static LARGE_INTEGER frequency = [] { LARGE_INTEGER f; QueryPerformanceFrequency(&f); return f; }();
			LARGE_INTEGER counter;
			QueryPerformanceCounter(&counter);
			const double seconds = static_cast<double>(counter.QuadPart) / static_cast<double>(frequency.QuadPart);
#ifdef OPTISHADE_MENU_TEST
			return seconds * g_testClock; // the menu's test runs a whole measurement in a few seconds
#else
			return seconds;
#endif
		}

		void log_line(const std::string &text) { menu_log(("Performance test: " + text).c_str()); }

		// OptiShadeMeasurements.txt in the game's OptiShade folder: one run a line, newest last.
		void load(const Menu &menu)
		{
			if (g_loaded)
				return;
			g_loaded = true;
			g_file = menu.settings.folder / L"OptiShadeMeasurements.txt";
			std::ifstream in(g_file);
			std::string line;
			while (std::getline(in, line))
			{
				Measurement m;
				char when[32] = {};
				if (std::sscanf(line.c_str(), "%31[^|]|%f|%f|%f|%f|%d|%d|%d", when, &m.fps, &m.low, &m.frameMs, &m.gameFps, &m.shown, &m.watts, &m.vramMb) == 8)
				{
					m.when = when;
					g_measurements.push_back(m);
				}
			}
			while (g_measurements.size() > KEPT_RUNS)
				g_measurements.erase(g_measurements.begin());
		}

		void save()
		{
			if (g_file.empty())
				return;
			std::ofstream out(g_file, std::ios::trunc);
			for (const Measurement &m : g_measurements)
				out << format("%s|%.1f|%.1f|%.2f|%.1f|%d|%d|%d\n", m.when.c_str(), m.fps, m.low, m.frameMs, m.gameFps, m.shown, m.watts, m.vramMb);
		}

		void begin(Phase phase)
		{
			g_run.phase = phase;
			g_run.phaseStart = now();
			g_run.last = g_run.phaseStart;
			g_run.frames.clear();
			g_run.wattSum = 0.0;
			g_run.wattSamples = 0;
			g_run.vramMax = 0;
			g_run.shownMax = 1;
			g_run.addShown = 1.0f;
			g_run.nextSample = 0.0;
		}

		// Collects a frame; true once the window is full.
		bool collect(const FusionLink *link, double settle, double length)
		{
			const double t = now();
			const double ms = (t - g_run.last) * 1000.0;
			g_run.last = t;
			if (t - g_run.phaseStart < settle)
				return false;
			// A loading pause: start the window again.
			if (ms > PAUSE_MS)
			{
				begin(g_run.phase);
				g_run.phaseStart = t - settle;
				return false;
			}
			g_run.frames.push_back(static_cast<float>(ms));
			if (t >= g_run.nextSample)
			{
				g_run.nextSample = t + 0.25;
				const monitor::Readings &r = monitor::readings();
				if (r.gpuPower > 0)
				{
					g_run.wattSum += r.gpuPower;
					++g_run.wattSamples;
				}
				g_run.vramMax = (std::max)(g_run.vramMax, r.vramUsed);
				if (link)
				{
					g_run.shownMax = (std::max)(g_run.shownMax, link->shown_per_game_frame());
					if (const mfgguard::Rates rates = link->rates(1000.0); rates.game > 0.0)
						g_run.addShown = (std::max)(g_run.addShown, static_cast<float>(rates.shown / 1000.0));
				}
			}
			return t - g_run.phaseStart >= settle + length && g_run.frames.size() >= 60;
		}

		// Average and 1% low (the frame rate of the slowest 1% of frames) of the window.
		void summarise(float &fps, float &low, float &frameMs)
		{
			std::vector<float> sorted = g_run.frames;
			double sum = 0.0;
			for (float ms : sorted)
				sum += ms;
			frameMs = sorted.empty() ? 0.0f : static_cast<float>(sum / sorted.size());
			fps = frameMs > 0.0f ? 1000.0f / frameMs : 0.0f;
			std::sort(sorted.begin(), sorted.end());
			const size_t worst = sorted.empty() ? 0 : sorted.size() - 1 - sorted.size() / 100;
			const float slow = sorted.empty() ? 0.0f : sorted[worst];
			low = slow > 0.0f ? 1000.0f / slow : 0.0f;
			fps *= g_run.addShown;
			low *= g_run.addShown;
			frameMs /= g_run.addShown;
		}

		int watts() { return g_run.wattSamples ? static_cast<int>(g_run.wattSum / g_run.wattSamples + 0.5) : -1; }

		// The multipliers OptiShade can set here, lowest first.
		std::vector<int> multipliers(Menu &menu, const FusionLink *link)
		{
			int most = 0;
			if (xess_route(link))
				most = link->get_int("fg.max", 0);
			else
				most = static_cast<int>(menu.mfg.status().safeMaximum);
			if (most < 2)
				most = 4;
			std::vector<int> list;
			for (int m = 2; m <= (std::min)(most, 6); ++m)
				list.push_back(m);
			return list;
		}

		void set_multiplier(Menu &menu, const FusionLink *link, int m)
		{
			if (g_run.xess && link)
			{
				link->set("fg.multiplier", m);
				link->set("fg.enabled", true);
			}
			else
				menu.mfg.request(MfgMode::fixed, static_cast<unsigned int>(m), g_run.mfgTarget);
		}

		void vsync_back(const FusionLink *link)
		{
			if (link && g_run.vsyncWasOn)
				link->set("vs.mode", 1);
			g_run.vsyncWasOn = false;
		}

		void restore(Menu &menu, Host &host)
		{
			const FusionLink *link = host.fusion();
			vsync_back(link);
			if (g_run.kind == Kind::frames || (g_run.kind == Kind::best && g_run.fgTouched))
			{
				if (g_run.xess && link)
				{
					if (!g_run.fgMultiplier.empty())
						link->set("fg.multiplier", g_run.fgMultiplier);
					if (!g_run.fgEnabled.empty())
						link->set("fg.enabled", g_run.fgEnabled);
				}
				else
					menu.mfg.request(g_run.mfgMode, g_run.mfgMultiplier, g_run.mfgTarget);
			}
			if (g_run.kind == Kind::best)
			{
				menu.settings.screenCap = g_run.screenCap;
				menu.settings.fpsLock = g_run.fpsLock;
			}
			if (link && g_run.neuralWasOn)
				link->set("nr.enabled", true);
		}

		void stop(Menu &menu, Host &host, const std::string &why)
		{
			restore(menu, host);
			if (g_run.kind == Kind::frames)
			{
				g_frames.cancelled = true;
				g_frames.why = why;
			}
			if (g_run.kind == Kind::best)
			{
				g_best.cancelled = true;
				g_best.why = why;
			}
			g_run.phase = Phase::idle;
			monitor::keep_reading(false);
			toast::show(toast::Kind::warning, tr("Performance test stopped"), why);
			log_line("stopped: " + why);
		}
	}

	bool frames_possible(Menu &menu, Host &host)
	{
		const FusionLink *link = host.fusion();
		if (xess_route(link))
			return true;
		const MfgStatus &s = menu.mfg.status();
		return s.installed && !s.compat;
	}

	bool best_possible(Menu &menu, Host &host)
	{
		const FusionLink *link = host.fusion();
		return (link && !link->get("fl.limit").empty()) || frames_possible(menu, host);
	}

	const BestResult &best_result() { return g_best; }

	void request(Kind kind)
	{
		if (g_run.phase != Phase::idle || bench::running())
			return;
		g_run.requested = true;
		g_run.kind = kind;
	}

	bool running() { return g_run.phase != Phase::idle || g_run.requested; }
	const std::vector<Measurement> &measurements() { return g_measurements; }
	const FrameResult &frame_result() { return g_frames; }

	void clear_measurements()
	{
		g_measurements.clear();
		save();
	}

	void update(Menu &menu, Host &host)
	{
		load(menu);
		const FusionLink *link = host.fusion();
		if (g_run.requested)
		{
			g_run.requested = false;
			// The menu closes first: drawn over the game, it would be measured too.
			if (menu.open)
			{
				menu.open = false;
				menu.closed(host);
			}
			g_run.neuralWasOn = link && link->get_bool("nr.enabled");
			if (g_run.neuralWasOn)
				link->set("nr.enabled", false);
			// What the player has is what is measured, but trying settings against each other needs room above the screen.
			g_run.vsyncWasOn = link && g_run.kind != Kind::measure && link->get("vs.mode") == "1";
			if (g_run.vsyncWasOn)
				link->set("vs.mode", 2);
			if (g_run.kind == Kind::best)
			{
				g_best = BestResult {};
				g_best.screen = monitor::screen_rate();
				g_run.screenCap = menu.settings.screenCap;
				g_run.fpsLock = menu.settings.fpsLock;
				g_run.fgTouched = false;
				// Measured without a lock first: the lock is part of what it chooses.
				menu.settings.screenCap = false;
				menu.settings.fpsLock = 0;
				toast::show(toast::Kind::info, tr("Finding your best settings"), tr("A minute or two. Play as you normally do with a steady view, and leave the menu closed. The frame rate changes while it measures."));
				if (frames_possible(menu, host))
				{
					g_frames = FrameResult {};
					g_frames.screen = g_best.screen;
					g_run.xess = xess_route(link);
					if (g_run.xess)
					{
						g_run.fgEnabled = link->get("fg.enabled");
						g_run.fgMultiplier = link->get("fg.multiplier");
					}
					else
					{
						const MfgStatus &s = menu.mfg.status();
						g_run.mfgMode = s.requestedMode;
						g_run.mfgMultiplier = s.requestedMultiplier;
						g_run.mfgTarget = s.dynamicTarget;
					}
					for (const int m : multipliers(menu, link))
						g_frames.steps.push_back(FrameStep { m });
					g_run.step = 0;
					g_run.fgTouched = true;
					log_line(format("best settings started: frame generation (%d multipliers), then the frame rate lock, screen %d Hz", static_cast<int>(g_frames.steps.size()), g_best.screen));
					set_multiplier(menu, link, g_frames.steps[0].multiplier);
					begin(Phase::frames);
				}
				else
				{
					g_best.note = tr("Frame generation can't be changed while the game runs here, so only the frame rate lock is tuned.");
					g_best.locks.push_back(LockStep {});
					g_run.lockStep = 0;
					log_line(format("best settings started: the frame rate lock only, screen %d Hz", g_best.screen));
					begin(Phase::lock);
				}
				monitor::keep_reading(true);
				return;
			}
			if (g_run.kind == Kind::measure)
			{
				toast::show(toast::Kind::info, tr("Measuring your frame rate"), tr("About half a minute. Play as you normally do, with the menu closed. Neural rendering is off while it measures."));
				log_line("measuring started");
				begin(Phase::measure);
			}
			else
			{
				g_frames = FrameResult {};
				g_frames.screen = monitor::screen_rate();
				g_run.xess = xess_route(link);
				if (g_run.xess)
				{
					g_run.fgEnabled = link->get("fg.enabled");
					g_run.fgMultiplier = link->get("fg.multiplier");
				}
				else
				{
					const MfgStatus &s = menu.mfg.status();
					g_run.mfgMode = s.requestedMode;
					g_run.mfgMultiplier = s.requestedMultiplier;
					g_run.mfgTarget = s.dynamicTarget;
				}
				for (const int m : multipliers(menu, link))
					g_frames.steps.push_back(FrameStep { m });
				g_run.step = 0;
				toast::show(toast::Kind::info, tr("Trying frame generation settings"), tr("About a minute. Keep a steady view, with the menu closed. The frame rate changes while it measures."));
				log_line(format("frame generation test started, %d multipliers, screen %d Hz", static_cast<int>(g_frames.steps.size()), g_frames.screen));
				set_multiplier(menu, link, g_frames.steps[0].multiplier);
				begin(Phase::frames);
			}
			monitor::keep_reading(true);
			return;
		}
		if (g_run.phase == Phase::idle)
			return;
		// Opening the menu would be measured too: it stops, and the player's settings come back.
		if (menu.open)
		{
			stop(menu, host, tr("The menu was opened, so the measuring stopped. Your settings are back."));
			return;
		}
		if (g_run.phase == Phase::measure)
		{
			if (!collect(link, MEASURE_SETTLE_S, MEASURE_S))
				return;
			Measurement m;
			summarise(m.fps, m.low, m.frameMs);
			m.shown = (std::max)(1, g_run.shownMax);
			m.gameFps = m.fps / static_cast<float>(m.shown);
			m.watts = watts();
			m.vramMb = g_run.vramMax ? static_cast<int>(g_run.vramMax / (1024 * 1024)) : -1;
			SYSTEMTIME at;
			GetLocalTime(&at);
			m.when = format("%04u-%02u-%02u %02u:%02u", at.wYear, at.wMonth, at.wDay, at.wHour, at.wMinute);
			g_measurements.push_back(m);
			while (g_measurements.size() > KEPT_RUNS)
				g_measurements.erase(g_measurements.begin());
			save();
			log_line(format("measured: %.0f FPS, 1%% low %.0f, %.1f ms, game %.0f FPS (%d shown each), %d W, %d MB", m.fps, m.low, m.frameMs, m.gameFps, m.shown, m.watts, m.vramMb));
			restore(menu, host);
			g_run.phase = Phase::idle;
			monitor::keep_reading(false);
			toast::show(toast::Kind::success, tr("Measured"), format(tr("%.0f FPS, 1%% low %.0f. The result is on the Performance page."), m.fps, m.low));
			return;
		}
		if (g_run.phase == Phase::lock)
		{
			if (!collect(link, LOCK_SETTLE_S, LOCK_S))
				return;
			LockStep &step = g_best.locks[g_run.lockStep];
			float frameMs = 0.0f;
			summarise(step.fps_shown, step.low, frameMs);
			step.gameFps = step.fps_shown / static_cast<float>((std::max)(1, g_run.shownMax));
			step.watts = watts();
			step.measured = true;
			log_line(format("lock %s: %.0f FPS shown, game %.0f FPS, 1%% low %.0f, %d W", step.kind == 0 ? "none" : step.kind == 1 ? "match the screen" : format("%d FPS", step.fps).c_str(), step.fps_shown, step.gameFps, step.low, step.watts));
			if (g_run.lockStep == 0)
			{
				// What to try: Match my screen when the game shows more than the screen can, and a fixed game frame rate
				// just under the steady one (a lock it can always hold gives evener frames and less power).
				const LockStep &open = g_best.locks[0];
				const int shown = (std::max)(1, g_run.shownMax);
				if (g_best.screen >= 30 && open.fps_shown > g_best.screen * 1.02f)
					g_best.locks.push_back(LockStep { 1 });
				int fixed = 0;
				for (const int l : LOCKS)
					if (l <= open.gameFps * 0.92f && (g_best.screen < 30 || l * shown <= g_best.screen))
						fixed = l;
				if (fixed >= 30)
					g_best.locks.push_back(LockStep { 2, fixed });
			}
			if (++g_run.lockStep < static_cast<int>(g_best.locks.size()))
			{
				const LockStep &next = g_best.locks[g_run.lockStep];
				menu.settings.screenCap = next.kind == 1;
				menu.settings.fpsLock = next.kind == 2 ? next.fps : 0;
				begin(Phase::lock);
				return;
			}
			// No lock, unless one keeps the smoothness (within 7%, or still at the screen's rate) and saves at least 8%
			// of the power or gives clearly evener frames. The one with the least power wins among those.
			const LockStep &open = g_best.locks[0];
			int chosen = 0;
			for (int i = 1; i < static_cast<int>(g_best.locks.size()); ++i)
			{
				const LockStep &c = g_best.locks[i];
				if (!c.measured)
					continue;
				const bool smooth = c.fps_shown >= open.fps_shown * 0.93f || (g_best.screen > 0 && c.fps_shown >= g_best.screen * 0.95f);
				const bool saves = c.watts > 0 && open.watts > 0 && c.watts <= open.watts * 0.92f;
				const bool steadier = open.fps_shown > 0.0f && c.fps_shown > 0.0f && c.low / c.fps_shown > open.low / open.fps_shown + 0.05f;
				if (!smooth || !(saves || steadier))
					continue;
				const LockStep &now = g_best.locks[chosen];
				if (chosen == 0 || (c.watts > 0 && (now.watts <= 0 || c.watts < now.watts)))
					chosen = i;
			}
			g_best.chosenLock = chosen;
			const LockStep &pick = g_best.locks[chosen];
			menu.settings.screenCap = pick.kind == 1;
			menu.settings.fpsLock = pick.kind == 2 ? pick.fps : 0;
			vsync_back(link);
			if (link && g_run.neuralWasOn)
				link->set("nr.enabled", true);
			g_best.done = true;
			g_run.phase = Phase::idle;
			monitor::keep_reading(false);
			log_line(format("best settings chose: frame generation %s, lock %s", g_best.multiplier ? format("%dx", g_best.multiplier).c_str() : "as it was", pick.kind == 0 ? "none" : pick.kind == 1 ? "match the screen" : format("%d FPS", pick.fps).c_str()));
			toast::show(toast::Kind::success, tr("Best settings found"), tr("They're on now. Keep them on the Performance page, or go back to yours."));
			return;
		}
		// Frame generation: one multiplier.
		if (!collect(link, FRAMES_SETTLE_S, FRAMES_S))
			return;
		FrameStep &step = g_frames.steps[g_run.step];
		float frameMs = 0.0f;
		summarise(step.fps, step.low, frameMs);
		step.gameFps = step.fps / static_cast<float>((std::max)(1, g_run.shownMax));
		step.watts = watts();
		step.shown = (std::max)(1, g_run.shownMax);
		step.measured = true;
		log_line(format("%dx: %.0f FPS shown (%d shown each), game %.0f FPS, 1%% low %.0f, %d W", step.multiplier, step.fps, g_run.shownMax, step.gameFps, step.low, step.watts));
		if (++g_run.step < static_cast<int>(g_frames.steps.size()))
		{
			set_multiplier(menu, link, g_frames.steps[g_run.step].multiplier);
			begin(Phase::frames);
			return;
		}
		// The lowest multiplier that reaches the screen's refresh rate (fewer generated frames look cleaner and respond
		// sooner); when none does, the one with the most frames shown, the lower one when they're within 3%.
		// Frame generation never ran (it's off in the game, or the game is in its menus): nothing to choose from.
		if (g_run.kind == Kind::best && std::none_of(g_frames.steps.begin(), g_frames.steps.end(), [](const FrameStep &s) { return s.measured && s.shown > 1; }))
		{
			// Frame generation isn't running (off in the game): yours stays, and the lock is still tuned.
			if (g_run.xess && link)
			{
				if (!g_run.fgMultiplier.empty())
					link->set("fg.multiplier", g_run.fgMultiplier);
				if (!g_run.fgEnabled.empty())
					link->set("fg.enabled", g_run.fgEnabled);
			}
			else
				menu.mfg.request(g_run.mfgMode, g_run.mfgMultiplier, g_run.mfgTarget);
			g_run.fgTouched = false;
			g_best.note = tr("Frame generation didn't run while it measured (it's off in the game), so only the frame rate lock is tuned.");
			g_best.locks.push_back(LockStep {});
			g_run.lockStep = 0;
			begin(Phase::lock);
			return;
		}
		if (std::none_of(g_frames.steps.begin(), g_frames.steps.end(), [](const FrameStep &s) { return s.measured && s.shown > 1; }))
		{
			stop(menu, host, tr("Frame generation didn't run while it measured. Turn it on in the game's graphics settings, then try again in a flight or a drive."));
			return;
		}
		int chosen = -1, best = -1;
		for (int i = 0; i < static_cast<int>(g_frames.steps.size()); ++i)
		{
			const FrameStep &s = g_frames.steps[i];
			if (!s.measured)
				continue;
			if (chosen < 0 && g_frames.screen > 0 && s.fps >= g_frames.screen * 0.95f)
				chosen = i;
			if (best < 0 || s.fps > g_frames.steps[best].fps * 1.03f)
				best = i;
		}
		g_frames.chosen = chosen >= 0 ? chosen : best;
		if (g_frames.chosen < 0)
		{
			stop(menu, host, tr("Frame generation didn't run while it measured. Turn it on in the game's graphics settings, then try again in a flight or a drive."));
			return;
		}
		set_multiplier(menu, link, g_frames.steps[g_frames.chosen].multiplier);
		if (g_run.kind == Kind::best)
		{
			// The chosen multiplier's numbers are the no-lock run; then the locks.
			const FrameStep &c = g_frames.steps[g_frames.chosen];
			g_best.multiplier = c.multiplier;
			g_best.locks.push_back(LockStep { 0, 0, false });
			g_run.lockStep = 0;
			begin(Phase::lock);
			return;
		}
		vsync_back(link);
		if (link && g_run.neuralWasOn)
			link->set("nr.enabled", true);
		g_frames.done = true;
		g_run.phase = Phase::idle;
		monitor::keep_reading(false);
		log_line(format("chose %dx", g_frames.steps[g_frames.chosen].multiplier));
		toast::show(toast::Kind::success, tr("Frame generation tested"), format(tr("%dx suits this PC best. Keep it on the Performance page."), g_frames.steps[g_frames.chosen].multiplier));
	}

	void keep_frames(Menu &menu, Host &host)
	{
		menu.save_settings(host);
		g_frames.kept = true;
		log_line("frame generation result kept");
	}

	void undo_frames(Menu &menu, Host &host)
	{
		g_run.kind = Kind::frames;
		g_run.neuralWasOn = false;
		restore(menu, host);
		g_frames.kept = true;
		g_frames.done = false;
		g_frames.cancelled = true;
		g_frames.why = tr("Your own setting is back.");
		log_line("frame generation result undone");
	}

	void keep_best(Menu &menu, Host &host)
	{
		menu.save_settings(host);
		g_best.kept = true;
		log_line("best settings kept");
	}

	void undo_best(Menu &menu, Host &host)
	{
		g_run.kind = Kind::best;
		g_run.neuralWasOn = false;
		g_run.fgTouched = g_best.multiplier > 0;
		restore(menu, host);
		g_best.kept = true;
		g_best.done = false;
		g_best.cancelled = true;
		g_best.why = tr("Your own settings are back.");
		log_line("best settings undone");
	}

	void draw_progress()
	{
		if (g_run.phase == Phase::idle)
			return;
		const bool measure = g_run.phase == Phase::measure;
		const bool best = g_run.kind == Kind::best;
		const bool lock = g_run.phase == Phase::lock;
		const double length = measure ? MEASURE_SETTLE_S + MEASURE_S : lock ? LOCK_SETTLE_S + LOCK_S : FRAMES_SETTLE_S + FRAMES_S;
		// Best settings: the frame generation steps, then up to three locks.
		const int fgSteps = best && g_run.fgTouched ? static_cast<int>(g_frames.steps.size()) : 0;
		const int lockSteps = best ? (std::max)(static_cast<int>(g_best.locks.size()), 3) : 0;
		const int total = measure ? 1 : best ? fgSteps + lockSteps : (std::max)(1, static_cast<int>(g_frames.steps.size()));
		const int step = measure ? 1 : best ? (std::min)(total, lock ? fgSteps + g_run.lockStep + 1 : g_run.step + 1) : g_run.step + 1;
		const float within = static_cast<float>((std::clamp)((now() - g_run.phaseStart) / length, 0.0, 0.97));
		const float done = (static_cast<float>(step - 1) + within) / static_cast<float>(total);
		const int left = static_cast<int>((static_cast<float>(total - step) + (1.0f - within)) * static_cast<float>(length) + 0.5f);

		const Palette &c = ui::colors();
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		const float u = ImGui::GetFontSize();
		const float width = (std::min)(u * 22.0f, display.x * 0.6f);
		const std::string title = measure ? tr("Measuring your frame rate") : best ? tr("Finding your best settings") : tr("Trying frame generation settings");
		const std::string detail = measure ? format(tr("About %d s left. Leave the menu closed."), left)
		                                   : format(tr("Step %d of %d, about %d s left. Keep a steady view and leave the menu closed."), step, total, left);
		const float wrap = width - u * 2.0f;
		const ImVec2 titleSize = ImGui::CalcTextSize(title.c_str(), nullptr, false, wrap);
		const ImVec2 detailSize = ImGui::CalcTextSize(detail.c_str(), nullptr, false, wrap);
		const ImVec2 min((display.x - width) * 0.5f, u * 1.2f);
		const ImVec2 max(min.x + width, min.y + u * 2.4f + titleSize.y + detailSize.y + u * 0.6f);
		ImDrawList *draw = ImGui::GetForegroundDrawList();
		ImVec4 panel = c.panelRaised;
		panel.w = 0.97f;
		ui::glass(draw, min, max, panel, u * 0.7f, true);
		const ImVec2 at(min.x + u, min.y + u * 0.7f);
		draw->AddText(nullptr, 0.0f, at, ImGui::ColorConvertFloat4ToU32(c.text), title.c_str(), nullptr, wrap);
		draw->AddText(nullptr, 0.0f, ImVec2(at.x, at.y + titleSize.y + u * 0.25f), ImGui::ColorConvertFloat4ToU32(c.muted), detail.c_str(), nullptr, wrap);
		const float barTop = max.y - u * 1.0f, barHeight = u * 0.35f;
		ImVec4 track = c.muted;
		track.w = 0.25f;
		draw->AddRectFilled(ImVec2(at.x, barTop), ImVec2(max.x - u, barTop + barHeight), ImGui::ColorConvertFloat4ToU32(track), barHeight * 0.5f);
		draw->AddRectFilled(ImVec2(at.x, barTop), ImVec2(at.x + (max.x - u - at.x) * (std::clamp)(done, 0.0f, 1.0f), barTop + barHeight), ImGui::ColorConvertFloat4ToU32(c.accent), barHeight * 0.5f);
	}
}

namespace optishade
{
	namespace
	{
		std::string fmt(const char *pattern, ...)
		{
			va_list args;
			va_start(args, pattern);
			char text[256];
			std::vsnprintf(text, sizeof(text), pattern, args);
			va_end(args);
			return text;
		}
	}

	void draw_perf_tests(Menu &menu, Host &host)
	{
		using namespace perftest;
		ui::card("##perftests", tr("Performance tests"), tr("Measure your game without neural rendering, and find the right frame generation"), [&] {
			const bool busy = perftest::running() || bench::running();
			ui::setting_row(tr("Measure"), tr("Half a minute of your game as it is, with neural rendering off while it measures. Change game settings between runs and compare them here. Start it in a flight or a drive, not in the game's menus."), [&] {
				if (ui::primary_button((std::string(tr("Measure")) + "###perfmeasure").c_str(), ImVec2(-1.0f, 0), !busy))
					request(Kind::measure);
			});
			const auto &runs = measurements();
			if (!runs.empty())
			{
				ImGui::Separator();
				for (auto it = runs.rbegin(); it != runs.rend(); ++it)
				{
					std::string value = fmt(tr("%.0f FPS  ·  1%% low %.0f  ·  %.1f ms"), it->fps, it->low, it->frameMs);
					if (it->shown > 1)
						value += "  ·  " + fmt(tr("game %.0f FPS"), it->gameFps);
					if (it->watts > 0)
						value += "  ·  " + fmt("%d W", it->watts);
					if (it->vramMb > 0)
						value += "  ·  " + fmt("%.1f GB", it->vramMb / 1024.0f);
					ui::status_row(it == runs.rbegin() ? ui::Icon::check : ui::Icon::chart, it->when.c_str(), value.c_str(), it == runs.rbegin() ? ui::Tone::good : ui::Tone::neutral);
				}
				if (ui::button((std::string(tr("Clear these")) + "###perfclear").c_str()))
					clear_measurements();
			}
			ImGui::Separator();
			const bool possible = frames_possible(menu, host);
			ui::setting_row(tr("Frame generation"), possible ? tr("Tries each multiplier and picks the lowest that reaches your screen's refresh rate: fewer generated frames look cleaner and respond sooner. About a minute. Frame generation must be on in the game. Nothing is saved until you keep it.")
			                                                 : tr("Needs OptiMFG in this game, or OptiShade's own frame generation."), [&] {
				if (ui::primary_button((std::string(tr("Try")) + "###perfframes").c_str(), ImVec2(-1.0f, 0), possible && !busy))
					request(Kind::frames);
			});
			const FrameResult &r = frame_result();
			if (r.done && !r.kept && r.chosen >= 0)
			{
				ImGui::Separator();
				for (int i = 0; i < static_cast<int>(r.steps.size()); ++i)
				{
					const FrameStep &s = r.steps[i];
					if (!s.measured)
						continue;
					std::string value = fmt(tr("%.0f FPS shown  ·  game %.0f FPS  ·  1%% low %.0f"), s.fps, s.gameFps, s.low);
					if (s.watts > 0)
						value += "  ·  " + fmt("%d W", s.watts);
					ui::status_row(i == r.chosen ? ui::Icon::check : ui::Icon::layers, fmt("%dx", s.multiplier).c_str(), value.c_str(), i == r.chosen ? ui::Tone::good : ui::Tone::neutral);
				}
				const FrameStep &c = r.steps[r.chosen];
				if (r.screen > 0 && c.fps < r.screen * 0.95f)
					ui::note(fmt(tr("None reached your screen's %d Hz, so the one with the most frames is chosen. Lower game settings help the game's own frame rate."), r.screen).c_str());
				else if (r.screen > 0)
					ui::note(fmt(tr("%dx reaches your screen's %d Hz. Frame rate lock: Match my screen keeps it there with less power."), c.multiplier, r.screen).c_str());
				const float half = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x) * 0.5f;
				if (ui::primary_button((std::string(tr("Keep this")) + "###perfkeep").c_str(), ImVec2(half, 0)))
					keep_frames(menu, host);
				ImGui::SameLine();
				if (ui::button((std::string(tr("Back to mine")) + "###perfundo").c_str(), ImVec2(half, 0)))
					undo_frames(menu, host);
			}
			else if (r.cancelled && !r.why.empty() && !r.kept)
				ui::note(r.why.c_str());
		});
	}
}

namespace optishade
{
	void draw_best_without_neural(Menu &menu, Host &host)
	{
		using namespace perftest;
		if (!best_possible(menu, host))
			return;
		ui::card("##bestall", tr("Best settings for this PC"), tr("Measures your game and picks frame generation and the frame rate lock for you"), [&] {
			const bool busy = perftest::running() || bench::running();
			ui::setting_row(tr("Find my best settings"), tr("Start it in a flight or a drive, not in the game's menus: it measures what's on screen. Takes a minute or two with the menu closed. Keep a steady view. It picks the frame generation multiplier where OptiShade can change it, then a frame rate lock only if it saves power or evens out the frames without losing smoothness. Nothing is saved until you keep the result."), [&] {
				if (ui::primary_button((std::string(tr("Start")) + "###bestallstart").c_str(), ImVec2(-1.0f, 0), !busy))
					request(Kind::best);
			});
			const BestResult &r = best_result();
			if (r.done && !r.kept && r.chosenLock >= 0)
			{
				ImGui::Separator();
				if (r.multiplier > 0)
					ui::status_row(ui::Icon::layers, tr("Frame generation"), fmt("%dx", r.multiplier).c_str(), ui::Tone::good);
				for (int i = 0; i < static_cast<int>(r.locks.size()); ++i)
				{
					const LockStep &s = r.locks[i];
					if (!s.measured)
						continue;
					const std::string name = s.kind == 0 ? std::string(tr("No lock")) : s.kind == 1 ? std::string(tr("Match my screen")) : fmt(tr("%d FPS"), s.fps);
					std::string value = fmt(tr("%.0f FPS shown  ·  game %.0f FPS  ·  1%% low %.0f"), s.fps_shown, s.gameFps, s.low);
					if (s.watts > 0)
						value += "  ·  " + fmt("%d W", s.watts);
					ui::status_row(i == r.chosenLock ? ui::Icon::check : ui::Icon::chart, name.c_str(), value.c_str(), i == r.chosenLock ? ui::Tone::good : ui::Tone::neutral);
				}
				if (!r.note.empty())
					ui::note(r.note.c_str());
				const float half = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x) * 0.5f;
				if (ui::primary_button((std::string(tr("Keep this")) + "###bestallkeep").c_str(), ImVec2(half, 0)))
					keep_best(menu, host);
				ImGui::SameLine();
				if (ui::button((std::string(tr("Back to mine")) + "###bestallundo").c_str(), ImVec2(half, 0)))
					undo_best(menu, host);
			}
			else if (r.cancelled && !r.why.empty() && !r.kept)
				ui::note(r.why.c_str());
		});
	}
}
