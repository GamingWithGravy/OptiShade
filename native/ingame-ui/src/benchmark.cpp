// Best settings for this PC (see benchmark.h).
#include "benchmark.h"
#include "perf_test.h"
#include "menu.h"
#include "host.h"
#include "fusion_link.h"
#include "i18n.h"
#include "toast.h"
#include "monitor.h"
#include "widgets.h"

#include <windows.h>

#include <filesystem>

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>

namespace optishade::bench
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

		// How long each step waits for the change to settle (a new model size is made again), then measures.
		// Measured after the settling, never from the step's start.
		constexpr double SETTLE_S = 3.0, MEASURE_S = 8.0, BASE_SETTLE_S = 2.0;
		// A step whose model never runs in this long is given up.
		constexpr double GIVE_UP_S = 12.0;
		// A frame this long is a loading pause or a hitch: the measuring starts again.
		constexpr double HITCH_MS = 250.0;
		// How much longer a game frame may get with neural rendering: Best look and Balanced. Light has no limit of
		// its own: it picks the least power among the settings that still look good.
		constexpr float ALLOWED[] = { 0.45f, 0.25f, 0.25f };
		// Light never goes below this model size: under it the model's detail falls off quickly.
		constexpr float LIGHT_FLOOR = 0.66f;

		enum class Phase { idle, starting, base, candidate, baseAgain };

		struct Run
		{
			Phase phase = Phase::idle;
			bool requested = false;
			Goal goal = Goal::balanced;
			int index = 0;           // the candidate being measured
			double phaseStart = 0.0; // seconds
			double windowStart = 0.0;
			double last = 0.0;       // the frame before
			double sumMs = 0.0;
			int frames = 0;
			double modelSum = 0.0;
			int modelSamples = 0;
			double wattSum = 0.0;
			int wattSamples = 0;
			int memMax = -1;
			double nextSample = 0.0;
			int shownMax = 1;        // frames shown for each game frame (frame generation)
			bool sawRunning = false;
		};

		Run g_run;
		Result g_result;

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

		void log_line(const std::string &text) { menu_log(("Best settings: " + text).c_str()); }

		// The game's OptiShade folder and its settings file, from the menu (set on the first update).
		std::filesystem::path g_folder, g_prefs;

		// OptiShadeBenchmark.json beside the menu: the last run, for the launcher's Performance page. `kept`: null until
		// the player keeps it or goes back to their own.
		void write_result(const char *kept)
		{
			if (g_folder.empty() || g_result.chosen < 0)
				return;
			const auto numbers = [](float ms, int watts, int mb) { return format("\"fps\":%d,\"watts\":%d,\"mb\":%d", fps(ms), watts, mb); };
			const auto one = [&](const Candidate &c) {
				return format("{\"passes\":%d,\"scale\":%.2f,\"half\":%s,\"before\":%s,\"turns\":%s,%s}", c.passes, c.scale, c.half ? "true" : "false", c.before ? "true" : "false", c.turns ? "true" : "false", numbers(c.realMs, c.watts, c.memMb).c_str());
			};
			SYSTEMTIME at;
			GetLocalTime(&at);
			std::string tried;
			for (const Candidate &c : g_result.tried)
				if (c.measured && c.usable)
					tried += (tried.empty() ? "" : ",") + one(c);
			const std::string text = format("{\"version\":1,\"when\":\"%04u-%02u-%02uT%02u:%02u:%02u\",\"goal\":%d,\"kept\":%s,\"cpuBound\":%s,\"base\":{%s},\"chosen\":%s,\"tried\":[%s]}\n",
				at.wYear, at.wMonth, at.wDay, at.wHour, at.wMinute, at.wSecond, static_cast<int>(g_result.goal), kept, g_result.cpuBound ? "true" : "false",
				numbers(g_result.baseMs, g_result.baseWatts, g_result.baseMemMb).c_str(), one(g_result.tried[g_result.chosen]).c_str(), tried.c_str());
			FILE *out = nullptr;
			if (_wfopen_s(&out, (g_folder / L"OptiShadeBenchmark.json").c_str(), L"wb") == 0 && out)
			{
				std::fwrite(text.data(), 1, text.size(), out);
				std::fclose(out);
			}
			else
				log_line("OptiShadeBenchmark.json couldn't be written");
		}

		// Asked for by launchers up to 1.0.129 ("Run it next time this game starts"): [Benchmark] RunAtStart=<goal> in the
		// settings file. Read once and removed; never run any more.
		int g_atStart = -1;
		bool g_atStartRead = false;
		double g_firstUpdate = 0.0;

		std::string english(const Candidate &c)
		{
			char text[96];
			std::snprintf(text, sizeof(text), "%d pass%s, model %d%%%s%s%s", c.passes, c.passes == 1 ? "" : "es", static_cast<int>(c.scale * 100.0f + 0.5f), c.half ? ", every second frame" : "", c.turns ? ", taking turns" : "", c.before ? ", before upscaling" : "");
			return text;
		}

		// From the best looking to the lightest. More passes refine more; every second frame with two or more passes
		// keeps frames even (they take turns), so it comes before one pass. With one pass it is uneven, so it isn't tried.
		std::vector<Candidate> candidates(const FusionLink &link, const Before &before)
		{
			const bool scaleKnown = !link.get("nr.scale").empty();
			const bool halfKnown = !before.half.empty();
			// Before upscaling only means something where the game has an upscaler of its own (Fusion Engine says path 1).
			const bool beforeKnown = !before.before.empty() && link.get_int("nr.path") == 1;
			const int passes = std::clamp(before.passes, 1, 5);
			std::vector<Candidate> list;
			const bool turnsKnown = !before.turns.empty();
			const auto add = [&](int p, float s, bool h, bool b = false, bool t = false) {
				Candidate c;
				c.passes = p;
				c.scale = s;
				c.half = h;
				c.before = b;
				c.turns = t;
				list.push_back(c);
			};
			add(passes, 1.0f, false);
			// Passes taking turns: more passes for about the cost of one. Three of them, and the player's own number.
			if (turnsKnown && passes < 3)
				add(3, 1.0f, false, false, true);
			if (turnsKnown && passes >= 2)
				add(passes, 1.0f, false, false, true);
			if (passes >= 2 && halfKnown)
				add(passes, 1.0f, true);
			if (passes >= 2)
				add(1, 1.0f, false);
			if (beforeKnown)
				add(1, 1.0f, false, true);
			if (scaleKnown)
				for (const float s : { 0.75f, 0.67f, 0.5f })
					add(1, s, false);
			return list;
		}

		void apply(const FusionLink &link, const Candidate &c)
		{
			link.set("nr.passes", c.passes);
			if (!link.get("nr.scale").empty())
				link.set("nr.scale", c.scale);
			if (!g_result.before.half.empty())
				link.set("nr.halfRate", c.half);
			if (!g_result.before.before.empty())
				link.set("nr.beforeUpscale", c.before);
			if (!g_result.before.turns.empty())
				link.set("nr.turns", c.turns);
		}

		// The player's guards and on/off back as they were; the model's settings too when `all`.
		void restore(const FusionLink &link, bool all)
		{
			Before &b = g_result.before;
			if (b.vsync)
				link.set("vs.mode", 1);
			b.vsync = false;
			if (!b.coolTarget.empty())
				link.set("nr.coolTarget", b.coolTarget);
			if (!b.memGuard.empty())
				link.set("nr.memGuard", b.memGuard);
			if (all)
			{
				link.set("nr.passes", b.passes);
				if (!link.get("nr.scale").empty())
				{
					if (b.scaleAuto)
						link.set("nr.scaleAuto", 1);
					else
						link.set("nr.scale", b.scale);
				}
				if (!b.half.empty())
					link.set("nr.halfRate", b.half);
				if (!b.before.empty())
					link.set("nr.beforeUpscale", b.before);
				if (!b.turns.empty())
					link.set("nr.turns", b.turns);
				link.set("nr.enabled", b.enabled);
			}
		}

		void stop(const FusionLink *link, const std::string &why)
		{
			if (link)
				restore(*link, true);
			g_run.phase = Phase::idle;
			g_result.cancelled = true;
			g_result.why = why;
			log_line("stopped, the player's settings are back");
			toast::show(toast::Kind::warning, tr("Best settings stopped"), why);
		}

		void begin_phase(Phase phase)
		{
			g_run.phase = phase;
			g_run.phaseStart = g_run.windowStart = g_run.last = now();
			g_run.sumMs = 0.0;
			g_run.frames = 0;
			g_run.modelSum = 0.0;
			g_run.modelSamples = 0;
			g_run.wattSum = 0.0;
			g_run.wattSamples = 0;
			g_run.memMax = -1;
			g_run.nextSample = 0.0;
			g_run.shownMax = 1;
			g_run.sawRunning = false;
		}

		// The game frame time measured in this step, or 0 while still settling or measuring.
		float measure(const FusionLink &link, bool needModel, double settle)
		{
			const double t = now();
			const double ms = (t - g_run.last) * 1000.0;
			g_run.last = t;
			// The measuring starts when the settling ends.
			if (t - g_run.phaseStart < settle)
			{
				g_run.windowStart = t;
				return 0.0f;
			}
			if (needModel && !link.get_bool("nr.running"))
			{
				g_run.windowStart = t;
				g_run.sumMs = 0.0;
				g_run.frames = 0;
				return 0.0f;
			}
			// A loading pause or a hitch: start measuring again.
			if (ms > HITCH_MS)
			{
				g_run.windowStart = t;
				g_run.sumMs = 0.0;
				g_run.frames = 0;
				g_run.modelSum = 0.0;
				g_run.modelSamples = 0;
				g_run.wattSum = 0.0;
				g_run.wattSamples = 0;
				return 0.0f;
			}
			g_run.sawRunning = true;
			g_run.sumMs += ms;
			++g_run.frames;
			if (t >= g_run.nextSample)
			{
				g_run.nextSample = t + 0.25;
				// Fusion Engine's own NVIDIA frame generation adds its frames after the ones counted here.
				g_run.shownMax = link.get("fg.route") == "dlssg" ? 1 : (std::max)(g_run.shownMax, link.shown_per_game_frame());
				if (const int w = monitor::readings().gpuPower; w > 0)
				{
					g_run.wattSum += w;
					++g_run.wattSamples;
				}
				// The last reading, not the highest: a model made again at a new size frees the old one a little later.
				g_run.memMax = link.get_int("nr.memUsed", g_run.memMax);
				if (needModel)
					if (const std::string gpu = link.get("nr.gpuMs"); !gpu.empty())
					{
						g_run.modelSum += std::strtod(gpu.c_str(), nullptr);
						++g_run.modelSamples;
					}
			}
			if (t - g_run.windowStart < MEASURE_S || g_run.frames < 30)
				return 0.0f;
			// Presented frames include the generated ones: a game frame is that many of them.
			return static_cast<float>(g_run.sumMs / g_run.frames) * static_cast<float>((std::max)(1, g_run.shownMax));
		}

		bool memory_fits(const FusionLink &link)
		{
			const int used = link.get_int("nr.memUsed", -1), budget = link.get_int("nr.memBudget", -1);
			return used <= 0 || budget <= 0 || used <= budget;
		}

		int watts() { return g_run.wattSamples ? static_cast<int>(g_run.wattSum / g_run.wattSamples + 0.5) : -1; }

		// Less power for (almost) the same frame rate: worth it. At most 2 FPS fewer (3% at high frame rates), and
		// clearly less power: 8% or 15 W, whichever is more, so a reading's wobble never decides.
		bool frames_close(const Candidate &lighter, const Candidate &than)
		{
			const float a = 1000.0f / (std::max)(lighter.realMs, 0.1f), b = 1000.0f / (std::max)(than.realMs, 0.1f);
			return a >= b - (std::max)(2.0f, b * 0.03f);
		}
		bool clearly_less_power(const Candidate &lighter, const Candidate &than)
		{
			return lighter.watts > 0 && than.watts > 0 && lighter.watts <= than.watts - (std::max)(15.0f, than.watts * 0.08f);
		}

		// The setting for the goal, among those measured. They're in order from the best looking to the lightest.
		int choose()
		{
			const auto &tried = g_result.tried;
			const float allowed = g_result.baseMs * (1.0f + ALLOWED[static_cast<int>(g_result.goal)]);
			// Balanced keeps a tenth of the graphics memory Windows allows to spare: running out causes stutter.
			const auto roomy = [&](const Candidate &c) {
				return c.fits && (g_result.goal != Goal::balanced || c.memMb <= 0 || g_result.budgetMb <= 0 || c.memMb <= g_result.budgetMb * 0.9f);
			};
			int last = -1;
			for (int i = 0; i < static_cast<int>(tried.size()); ++i)
				if (tried[i].measured && tried[i].usable)
					last = i;
			if (last < 0)
				return -1;
			if (g_result.goal == Goal::light)
			{
				// With power read: the least power among those that still look good; within 3%, the better looking one.
				int byPower = -1;
				bool allPower = true;
				for (int i = 0; i <= last; ++i)
				{
					const Candidate &c = tried[i];
					if (!c.measured || !c.usable || !c.fits || c.scale < LIGHT_FLOOR)
						continue;
					if (c.watts <= 0)
					{
						allPower = false;
						break;
					}
					if (byPower < 0 || c.watts < tried[byPower].watts * 0.97f)
						byPower = i;
				}
				if (allPower && byPower >= 0)
					return byPower;
				// Without power readings: the least work for the graphics card, the model's own GPU time (with a frame rate
				// limit each millisecond saved is power saved). Within 5% the better looking one; memory decides equals.
				int best = -1;
				for (int i = 0; i <= last; ++i)
				{
					const Candidate &c = tried[i];
					if (!c.measured || !c.usable || !c.fits || c.scale < LIGHT_FLOOR)
						continue;
					if (best < 0)
					{
						best = i;
						continue;
					}
					const Candidate &b = tried[best];
					const float cost = c.modelMs > 0.0f && b.modelMs > 0.0f ? c.modelMs : c.realMs;
					const float bestCost = c.modelMs > 0.0f && b.modelMs > 0.0f ? b.modelMs : b.realMs;
					if (cost < bestCost * 0.95f || (cost <= bestCost * 1.05f && c.memMb > 0 && b.memMb > 0 && c.memMb < b.memMb - 64))
						best = i;
				}
				return best >= 0 ? best : last;
			}
			for (int i = 0; i <= last; ++i)
				if (tried[i].measured && tried[i].usable && roomy(tried[i]) && (tried[i].realMs <= allowed || g_result.cpuBound))
				{
					// Hardly any slower and clearly lighter? Two passes on alternate frames against one pass, for example:
					// the lighter one only when it costs no picture (same size, same or more passes).
					int pick = i;
					for (int j = i + 1; j <= last; ++j)
					{
						const Candidate &a = tried[i], &b = tried[j];
						if (b.measured && b.usable && roomy(b) && b.scale >= a.scale - 0.001f && b.passes >= a.passes && !b.before && b.realMs < a.realMs * 0.9f)
						{
							pick = j;
							break;
						}
					}
					// Then power: one that draws clearly less for at most a couple of frames fewer. Balanced takes any such
					// setting; Best look only one that keeps the picture (same size, same passes, not before upscaling).
					for (int j = 0; j <= last; ++j)
					{
						const Candidate &a = tried[pick], &b = tried[j];
						if (j == pick || !b.measured || !b.usable || !roomy(b) || !(b.realMs <= allowed || g_result.cpuBound))
							continue;
						const bool samePicture = b.scale >= a.scale - 0.001f && b.passes >= a.passes && b.before == a.before;
						if ((g_result.goal == Goal::balanced || samePicture) && frames_close(b, a) && clearly_less_power(b, a))
							pick = j;
					}
					return pick;
				}
			return last;
		}

		void finish(const FusionLink &link)
		{
			g_result.chosen = choose();
			if (g_result.chosen < 0)
			{
				stop(&link, tr("Neural rendering didn't run with any of the settings tried, so yours are back."));
				return;
			}
			apply(link, g_result.tried[g_result.chosen]);
			restore(link, false);
			g_run.phase = Phase::idle;
			g_result.done = true;
			const Candidate &c = g_result.tried[g_result.chosen];
			write_result("null");
			log_line(format("chose %s for goal %d: %.1f ms a game frame (%.1f ms without neural rendering), model %.1f ms, %d W (%d W without), %d MB", english(c).c_str(), static_cast<int>(g_result.goal), c.realMs, g_result.baseMs, c.modelMs, c.watts, g_result.baseWatts, c.memMb));
			toast::show(toast::Kind::success, tr("Best settings found"), format(tr("%s, about %d FPS. Open the menu to keep them or go back to yours."), describe(c).c_str(), fps(c.realMs)));
		}

		void next_candidate(const FusionLink &link)
		{
			auto &tried = g_result.tried;
			while (g_run.index < static_cast<int>(tried.size()) && !tried[g_run.index].usable)
				++g_run.index;
			if (g_run.index >= static_cast<int>(tried.size()))
			{
				// Without neural rendering once more: a frame rate that moved on its own (weather, a loading area,
				// another program) would make the comparison meaningless.
				link.set("nr.enabled", false);
				log_line("without neural rendering again, to check the frame rate held steady");
				begin_phase(Phase::baseAgain);
				return;
			}
			apply(link, tried[g_run.index]);
			log_line("trying " + english(tried[g_run.index]));
			begin_phase(Phase::candidate);
		}
	}

	void request(Goal goal)
	{
		if (g_run.phase != Phase::idle || perftest::running())
			return;
		g_run.requested = true;
		g_run.goal = goal;
	}

	bool running() { return g_run.phase != Phase::idle || g_run.requested; }

	float progress()
	{
		if (g_run.phase == Phase::idle)
			return 0.0f;
		const float steps = static_cast<float>(g_result.tried.size() + 2);
		const float done = g_run.phase == Phase::base ? 0.0f : static_cast<float>(g_run.index + 1);
		return (std::min)(1.0f, done / steps);
	}

	const Result &result() { return g_result; }

	void draw_progress()
	{
		if (g_run.phase == Phase::idle || g_result.tried.empty())
			return;
		// Steps: without neural rendering, each setting, without it again. Within a step the bar moves with the time
		// it normally takes, never quite to its end, so it keeps moving even while a step waits for the model.
		const int total = static_cast<int>(g_result.tried.size()) + 2;
		const bool base = g_run.phase == Phase::base, again = g_run.phase == Phase::baseAgain;
		const int step = base ? 1 : again ? total : (std::min)(g_run.index + 2, total - 1);
		const double length = (base || again ? BASE_SETTLE_S : SETTLE_S) + MEASURE_S;
		const float within = static_cast<float>((std::clamp)((now() - g_run.phaseStart) / length, 0.0, 0.95));
		const float done = (std::clamp)((static_cast<float>(step - 1) + within) / static_cast<float>(total), 0.0f, 1.0f);
		const int left = static_cast<int>((static_cast<float>(total - step) + (1.0f - within)) * static_cast<float>(SETTLE_S + MEASURE_S) + 0.5f);

		const Palette &c = ui::colors();
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		const float u = ImGui::GetFontSize();
		const float width = (std::min)(u * 22.0f, display.x * 0.6f);
		const std::string title = tr("Finding your best settings");
		const std::string detail = format(tr("Step %d of %d, about %d s left. Keep a steady view and leave the menu closed."), step, total, left);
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
		draw->AddRectFilled(ImVec2(at.x, barTop), ImVec2(at.x + (max.x - u - at.x) * done, barTop + barHeight), ImGui::ColorConvertFloat4ToU32(c.accent), barHeight * 0.5f);
	}

	void update(Menu &menu, Host &host)
	{
		const FusionLink *link = host.fusion();
		if (!g_atStartRead)
		{
			g_atStartRead = true;
			g_folder = menu.settings.folder;
			g_prefs = menu.settings.prefs;
			g_firstUpdate = now();
			g_atStart = static_cast<int>(GetPrivateProfileIntW(L"Benchmark", L"RunAtStart", -1, g_prefs.c_str()));
			// The launcher no longer asks for a run at the start (it measured menus and loading screens): an older
			// request is cleared, not run. The player starts it on the Performance page, in a flight.
			if (g_atStart >= 0)
			{
				WritePrivateProfileStringW(L"Benchmark", L"RunAtStart", nullptr, g_prefs.c_str());
				log_line(format("an older launcher asked for a run at this start (goal %d): cleared, not run", g_atStart));
				g_atStart = -1;
			}
		}
		// Once neural rendering has run a while (the game is in, not on a loading screen): about 40 s after the start
		// at the earliest. Given up after 10 minutes without it.
		if (g_atStart >= 0 && link && g_run.phase == Phase::idle && !g_run.requested)
		{
			static double runningSince = 0.0;
			const double t = now();
			if (!link->get_bool("nr.enabled") || !link->get_bool("nr.running") || menu.open)
				runningSince = 0.0;
			else if (runningSince == 0.0)
				runningSince = t;
			if (runningSince > 0.0 && t - runningSince > 20.0 && t - g_firstUpdate > 40.0)
			{
				request(static_cast<Goal>((std::min)(g_atStart, 2)));
				g_atStart = -1;
			}
			else if (t - g_firstUpdate > 600.0)
			{
				log_line("asked for at this start, but neural rendering never ran: not started");
				g_atStart = -1;
			}
		}
		if (g_run.requested)
		{
			g_run.requested = false;
			if (!link)
				return;
			// The menu closes first: drawn on top of the game, it would be measured too.
			if (menu.open)
			{
				menu.open = false;
				menu.closed(host);
			}
			g_result = Result {};
			g_result.goal = g_run.goal;
			Before &b = g_result.before;
			b.enabled = link->get_bool("nr.enabled");
			b.passes = link->get_int("nr.passes", 1);
			b.scale = link->get_float("nr.scale", 1.0f);
			b.scaleAuto = link->get("nr.scaleAuto") == "1";
			b.half = link->get("nr.halfRate");
			b.before = link->get("nr.beforeUpscale");
			b.turns = link->get("nr.turns");
			b.coolTarget = link->get("nr.coolTarget");
			b.memGuard = link->get("nr.memGuard");
			g_result.tried = candidates(*link, b);
			b.vsync = link->get("vs.mode") == "1";
			if (b.vsync)
				link->set("vs.mode", 2);
			// The guards would change the model while it is measured: held off until the end.
			if (!b.coolTarget.empty())
				link->set("nr.coolTarget", 0);
			if (!b.memGuard.empty())
				link->set("nr.memGuard", false);
			link->set("nr.compare", 0);
			link->set("nr.enabled", false);
			log_line(format("started, goal %d, %d settings to try", static_cast<int>(g_run.goal), static_cast<int>(g_result.tried.size())));
			toast::show(toast::Kind::info, tr("Finding the best settings"), tr("About two minutes. Keep a steady view and leave the menu closed. The picture changes while it measures."));
			begin_phase(Phase::base);
			return;
		}
		// Power is read for the whole run, with the hardware readout on or off.
		monitor::keep_reading(g_run.phase != Phase::idle);
		if (g_run.phase == Phase::idle)
			return;
		if (!link)
		{
			stop(nullptr, tr("Fusion Engine stopped answering."));
			return;
		}
		// Opening the menu would be measured too: it stops, and the player's settings come back.
		if (menu.open)
		{
			stop(link, tr("The menu was opened, so the measuring stopped. Your settings are back."));
			return;
		}
		if (g_run.phase == Phase::base)
		{
			const float ms = measure(*link, false, BASE_SETTLE_S);
			if (ms <= 0.0f)
				return;
			g_result.baseMs = ms;
			g_result.baseWatts = watts();
			g_result.baseMemMb = g_run.memMax;
			g_result.budgetMb = link->get_int("nr.memBudget", -1);
			log_line(format("without neural rendering: %.1f ms a game frame (%d shown each), %d W, %d MB of %d MB", ms, g_run.shownMax, g_result.baseWatts, g_result.baseMemMb, g_result.budgetMb));
			link->set("nr.enabled", true);
			g_run.index = 0;
			next_candidate(*link);
			return;
		}
		if (g_run.phase == Phase::baseAgain)
		{
			const float ms = measure(*link, false, BASE_SETTLE_S);
			if (ms <= 0.0f)
				return;
			link->set("nr.enabled", true);
			const float drift = std::fabs(ms - g_result.baseMs) / (std::max)(g_result.baseMs, 0.1f);
			log_line(format("without neural rendering again: %.1f ms a game frame (%.0f%% from the start)", ms, drift * 100.0f));
			if (drift > 0.15f)
			{
				stop(link, tr("Your frame rate changed too much on its own while it measured (weather, a loading area or another program), so the results can't be trusted. Your settings are back. Try again with a steadier view."));
				return;
			}
			g_result.baseMs = (g_result.baseMs + ms) * 0.5f;
			finish(*link);
			return;
		}
		// A candidate.
		Candidate &c = g_result.tried[g_run.index];
		if (!g_run.sawRunning && now() - g_run.phaseStart > GIVE_UP_S)
		{
			c.usable = false;
			log_line(english(c) + ": the model didn't run, skipped");
			++g_run.index;
			next_candidate(*link);
			return;
		}
		// Every second frame that isn't in use here (another path) is no saving.
		if (c.half && now() - g_run.phaseStart > SETTLE_S && !link->get_bool("nr.halfRateNow"))
		{
			c.usable = false;
			log_line(english(c) + ": every second frame isn't in use here, skipped");
			++g_run.index;
			next_candidate(*link);
			return;
		}
		const float ms = measure(*link, true, SETTLE_S);
		if (ms <= 0.0f)
			return;
		c.measured = true;
		c.realMs = ms;
		c.modelMs = g_run.modelSamples ? static_cast<float>(g_run.modelSum / g_run.modelSamples) : 0.0f;
		c.fits = memory_fits(*link);
		c.watts = watts();
		c.memMb = g_run.memMax;
		log_line(format("%s: %.1f ms a game frame, model %.1f ms, %d W, %d MB, memory %s", english(c).c_str(), c.realMs, c.modelMs, c.watts, c.memMb, c.fits ? "fits" : "over the budget"));
		// The full model costs (almost) nothing: the game waits on the processor, not the graphics card.
		if (g_run.index == 0 && c.realMs <= g_result.baseMs * 1.05f && c.fits)
			g_result.cpuBound = true;
		// Every setting is measured: Light compares them all.
		++g_run.index;
		next_candidate(*link);
	}

	void keep(Menu &menu, Host &host)
	{
		menu.save_settings(host);
		write_result("true");
		g_result.kept = true;
		log_line("kept");
	}

	void undo(const FusionLink &link)
	{
		write_result("false");
		restore(link, true);
		g_result.kept = true;
		g_result.done = false;
		g_result.cancelled = true;
		g_result.why = tr("Your own settings are back.");
		log_line("undone, the player's settings are back");
	}

	std::string describe(const Candidate &c)
	{
		std::string text = format(trn("%d pass", "%d passes", c.passes), c.passes);
		text += ", ";
		text += c.scale >= 0.995f ? std::string(tr("full size")) : format(tr("model at %d%%"), static_cast<int>(c.scale * 100.0f + 0.5f));
		if (c.half)
		{
			text += ", ";
			text += tr("every second frame");
		}
		if (c.turns)
		{
			text += ", ";
			text += tr("passes take turns");
		}
		if (c.before)
		{
			text += ", ";
			text += tr("before upscaling");
		}
		return text;
	}

	int fps(float ms) { return ms > 0.0f ? static_cast<int>(1000.0f / ms + 0.5f) : 0; }
}
