// Developer only: the power guard's decisions against stand-in cards and games. Nothing here is shipped.

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <functional>
#include <random>
#include <string>
#include <vector>

#include "optishade_power_control.h"
#include "optishade_memory_control.h"
#include "optishade_paths_control.h"
#include "optishade_shown_count.h"
using OptiShadePower::Control;
using OptiShadePower::Input;

// One card in one scene.
struct Plant
{
	float limit = 450, rest = 80, most = 450;
	float cpu = 5;    // milliseconds the rest of the PC needs for a frame
	float scene = 10; // milliseconds of the card for the game
	float model = 8;  // and for one full pass
	unsigned passes = 1;
	float density = 1.0f; // how much of the card's power the scene asks for while it works
	float slows = 0.0f; // a card given less to do lowers its clock until it is this busy (0.85), so it still looks busy; 0: it doesn't

	float modelMs(float factor, unsigned most_passes) const { return model * factor * factor * static_cast<float>((std::min)(passes, most_passes)); }
	float cardMs(float factor, unsigned p) const { return scene + modelMs(factor, p); }
	float fps(float factor, unsigned p, float cap) const
	{
		const float free = 1000.0f / (std::max)(cpu, cardMs(factor, p));
		return cap > 0 ? (std::min)(cap, free) : free;
	}
	float watts(float factor, unsigned p, float f) const
	{
		return rest + (most - rest) * f / 1000.0f * (scene * density + modelMs(factor, p) * 1.1f);
	}
};

struct Run
{
	Control control;
	Plant plant;
	Input in;
	double now = 100;
	float fps = 0, watts = 0, fullFps = 0;
	int changes = 0, lastStep = 0, worstStep = 0;
	float minShare = 10; // frames against what the full model would give
	std::mt19937 random { 7 };
	bool noBusy = false, trace = false, flight = false;

	float noise(float part) { return 1.0f + part * (std::uniform_real_distribution<float>(-1, 1)(random)); }

	void seconds(int count, int settle = 0)
	{
		for (int i = 0; i < count; ++i)
		{
			now += 1;
			const float factor = control.Factor();
			const unsigned p = control.Passes();
			fps = plant.fps(factor, p, control.Cap()) * noise(0.015f);
			watts = (std::min)(plant.most * 1.02f, plant.watts(factor, p, fps)) * noise(0.03f);
			fullFps = plant.fps(1.0f, 99, 0);
			float worked = (std::min)(100.0f, plant.cardMs(factor, p) * fps / 10.0f);
			if (plant.slows > 0.0f)
				worked /= std::clamp(worked / (plant.slows * 100.0f), 0.5f, 1.0f);
			const float busy = worked * noise(0.04f);
			in.now = now;
			in.watts = watts;
			in.limit = plant.limit;
			in.fps = fps;
			in.busy = noBusy ? -1 : static_cast<int>((std::min)(100.0f, busy));
			in.passes = plant.passes;
			in.working = true;
			const auto event = control.Tick(in);
			if (control.StepNow() != lastStep) { changes++; if (flight) std::printf("  %5.0f s: step %d -> %d, scene %.1f ms, %.0f W of %.0f\n", now - 100, lastStep, control.StepNow(), plant.scene, watts, control.Target()); lastStep = control.StepNow(); }
			if (i >= settle) minShare = (std::min)(minShare, fps / fullFps);
			if (trace) std::printf("  %4.0f  %5.1f W (%3.0f wanted)  %5.1f fps (full %5.1f)  step %d cap %5.1f kept %5.1f event %d\n", now - 100, watts, control.Target(), fps, fullFps, control.StepNow(), control.Cap(), control.Kept(), static_cast<int>(event));
		}
	}
	// The average over some seconds.
	float average(int count)
	{
		float sum = 0;
		for (int i = 0; i < count; ++i) { seconds(1); sum += watts; }
		return sum / static_cast<float>(count);
	}
};

static int failed = 0;
static void check(bool ok, const std::string &what, const Run &run)
{
	if (!ok) failed++;
	std::printf("%s %s  [step %d, %.0f W of %.0f, %.1f fps of %.1f, %d changes%s]\n", ok ? "ok  " : "FAIL", what.c_str(), run.control.StepNow(), run.control.Smooth(), run.control.Target(), run.fps, run.fullFps, run.changes, run.control.Spent() ? ", spent" : "");
}

// The tester's X-Plane: an RTX 4090, 20 frames a second set by the rest of the PC, two passes.
static Plant xplane()
{
	Plant p;
	p.cpu = 48.5f; p.scene = 27; p.model = 8.7f; p.passes = 2;
	return p;
}
// A 5090 at 4K, the card sets the frame rate.
static Plant bound()
{
	Plant p;
	p.limit = p.most = 600; p.cpu = 6; p.scene = 14; p.model = 12; p.passes = 1; p.density = 0.85f;
	return p;
}

int main(int argc, char **argv)
{
	const bool trace = argc > 1 && std::strcmp(argv[1], "trace") == 0;

	{
		Run run; run.plant = xplane(); run.in.percent = 75; run.trace = trace;
		run.seconds(60);
		const float at75 = run.average(20);
		check(at75 <= run.control.Target() * 1.04f, "X-Plane, 75%: reached within a minute, " + std::to_string(static_cast<int>(at75)) + " W", run);
		run.in.percent = 65; run.seconds(45);
		const float at65 = run.average(20);
		check(at65 <= run.control.Target() * 1.04f || (run.control.StepNow() == OptiShadePower::LAST && run.control.Spent()), "X-Plane, 65%: reached, or everything given and said so, " + std::to_string(static_cast<int>(at65)) + " W", run);
		check(at65 < at75 - 10, "X-Plane: 65% uses less than 75%", run);
		const int low = run.control.StepNow();
		run.in.percent = 85; run.seconds(60);
		const float at85 = run.average(20);
		check(run.control.StepNow() < low && at85 <= run.control.Target() * 1.04f, "X-Plane, up to 85%: the model gets its size back, " + std::to_string(static_cast<int>(at85)) + " W", run);
		check(run.minShare > 0.93f, "X-Plane: no frames lost on the way", run);
	}
	for (const int percent : { 85, 75, 65 })
	{
		Run run; run.plant = bound(); run.in.percent = percent;
		run.seconds(70, 70);
		run.minShare = 10;
		const float watts = run.average(30);
		check(watts <= run.control.Target() * 1.04f || run.control.Spent(), "card sets the rate, " + std::to_string(percent) + "%: " + std::to_string(static_cast<int>(watts)) + " W", run);
		check(run.minShare > 0.93f, "  and the frames of the full model are kept", run);
		run.changes = 0; run.seconds(600);
		check(run.changes <= 4, "  and it settles: changes in ten minutes", run);
		check(run.minShare > 0.93f, "  with no frames lost", run);
	}
	{
		Run run; run.plant = bound(); run.in.percent = 75;
		run.seconds(60);
		run.plant.scene = 4; // looking at the sky
		run.seconds(8); run.minShare = 10; run.seconds(30);
		check(run.minShare > 0.9f, "a lighter scene gets its frames within 8 seconds", run);
		run.plant.scene = 22;
		run.seconds(15); run.minShare = 10; run.seconds(60);
		check(run.minShare > 0.93f, "and a heavier one is not held under the full model", run);
		run.plant.scene = 14; run.seconds(40);
		check(run.average(20) <= run.control.Target() * 1.05f, "and back: the power is held again", run);
	}
	for (const float scene : { 14.0f, 8.0f, 5.0f })
	{
		// A card that lowers its clock when frames are held still looks busy: that isn't a heavier scene.
		Run run; run.plant = bound(); run.plant.slows = 0.85f; run.plant.scene = scene; run.in.percent = 75;
		run.seconds(120); run.minShare = 10; run.changes = 0; run.seconds(1800);
		check(run.minShare > 0.9f, "a card that lowers its clock, half an hour, scene " + std::to_string(static_cast<int>(scene)) + " ms: no frames lost, least share " + std::to_string(run.minShare), run);
	}
	for (const int kind : { 0, 1, 2 })
	{
		// The game stops for a minute in the middle of a measurement (loading), and goes on in another scene: what was
		// measured before and after has nothing to do with each other.
		Run run; run.plant = bound(); run.in.percent = 75;
		run.plant.scene = 24;
		while (run.control.StepNow() == 0 && run.now < 160) run.seconds(1);
		run.seconds(4);
		const int kinds = kind;
		for (int i = 0; i < 70 && kinds != 2; ++i)
		{
			run.now += 1;
			run.in.now = run.now; run.in.watts = 110; run.in.busy = 8;
			run.in.fps = kinds == 0 ? 0.4f : 30.0f; run.in.working = kinds == 0;
			run.control.Tick(run.in);
		}
		if (kinds == 2) run.now += 70; // no frames at all, so nobody asked
		run.plant.scene = 5;
		run.seconds(12); run.minShare = 10; run.seconds(60);
		check(run.minShare > 0.93f, std::string("a pause while measuring (") + (kinds == 0 ? "hardly a frame" : kinds == 1 ? "no model" : "no frames") + "): no frames lost after it", run);
		run.plant.scene = 14; run.seconds(60);
		check(run.average(20) <= run.control.Target() * 1.05f, "  and the power is held", run);
	}
	{
		Run run; run.plant = bound(); run.in.percent = 65; run.in.vr = true;
		bool held = false;
		for (int i = 0; i < 200; ++i) { run.seconds(1); held |= run.control.Cap() > 0; }
		check(!held, "VR: frames are never held", run);
		check(run.control.StepNow() > 0, "VR: the model still gives way", run);
	}
	for (const int first : { 0, 1 })
	{
		Run run; run.plant = bound(); run.in.percent = 65; run.in.first = first; run.in.floor = 25;
		run.seconds(120);
		const float watts = run.average(20);
		check(watts <= run.control.Target() * 1.05f, std::string("holding frames chosen (") + (first ? "frames only" : "model first") + "): " + std::to_string(static_cast<int>(watts)) + " W", run);
	}
	for (const bool cardSets : { false, true })
	{
		// A flight: the scene gets lighter and heavier every half minute to two minutes, for 45 minutes. Every change of the
		// model's size makes it again (a hitch and a picture without the model), so it settles instead of following each one.
		Run run; run.plant = cardSets ? bound() : xplane(); run.in.percent = 75;
		run.flight = trace;
		const float base = run.plant.scene;
		std::mt19937 random { 11 };
		run.seconds(90);
		run.changes = 0;
		for (int left = 45 * 60; left > 0;)
		{
			const int stay = std::uniform_int_distribution<int>(30, 120)(random);
			run.plant.scene = base * std::uniform_real_distribution<float>(0.7f, 1.35f)(random);
			run.seconds(stay);
			left -= stay;
		}
		check(run.changes <= 12, std::string("a flight of 45 minutes (") + (cardSets ? "the card sets the rate" : "the PC sets it") + "): the model's size changed " + std::to_string(run.changes) + " times", run);
	}
	{
		Run run; run.plant = bound(); run.in.percent = 75; run.noBusy = true;
		run.seconds(90); run.minShare = 10; run.seconds(60);
		check(run.minShare > 0.9f, "a card that doesn't say how busy it is: no frames lost", run);
	}
	{
		// Every mix of PC and card: it never loses frames, and either gets there or says it can't.
		int bad = 0, lost = 0, restless = 0, total = 0;
		std::mt19937 random { 3 };
		const auto pick = [&](float a, float b) { return std::uniform_real_distribution<float>(a, b)(random); };
		for (int i = 0; i < 2000; ++i)
		{
			Run run; run.random.seed(i);
			run.plant.limit = run.plant.most = pick(160, 600);
			run.plant.cpu = pick(4, 50); run.plant.scene = pick(3, 40); run.plant.model = pick(3, 20);
			run.plant.passes = 1 + i % 3; run.plant.density = pick(0.6f, 1.0f);
			run.in.percent = (std::vector<int> { 85, 75, 65, 55 })[i % 4];
			run.seconds(100, 100); run.minShare = 10; run.changes = 0;
			const float watts = run.average(40);
			run.seconds(300);
			total++;
			const bool ok = watts <= run.control.Target() * 1.05f || run.control.Spent() || (run.control.StepNow() == OptiShadePower::LAST && watts <= run.control.Target() * 1.12f);
			if (!ok) { bad++; if (trace && bad < 4) std::printf("  bad %d: cpu %.1f scene %.1f model %.1f x%u limit %.0f %d%%: %.0f W of %.0f step %d\n", i, run.plant.cpu, run.plant.scene, run.plant.model, run.plant.passes, run.plant.limit, run.in.percent, watts, run.control.Target(), run.control.StepNow()); }
			if (run.minShare < 0.88f) { lost++; if (trace && lost < 4) std::printf("  lost %d: cpu %.1f scene %.1f model %.1f x%u limit %.0f %d%%: %.2f step %d\n", i, run.plant.cpu, run.plant.scene, run.plant.model, run.plant.passes, run.plant.limit, run.in.percent, run.minShare, run.control.StepNow()); }
			if (run.changes > 6) { restless++; if (trace && restless < 4) std::printf("  restless %d: %d changes\n", i, run.changes); }
		}
		Run none;
		check(bad * 200 <= total, std::to_string(total) + " mixes: missed the target without saying so " + std::to_string(bad), none);
		check(lost * 100 <= total, "  lost frames " + std::to_string(lost), none);
		check(restless * 100 <= total, "  kept changing " + std::to_string(restless), none);
	}
	// DLSS or the feed.
	{
		using OptiShadePaths::Control;
		Run none;
		const auto frames = [](Control &c, float seconds, int features, bool standsBy, bool used) {
			for (float t = 0; t < seconds; t += 1 / 60.0f)
			{
				if (used)
					c.Used();
				c.Frame(1 / 60.0f, features, standsBy);
			}
		};
		{ Control c; frames(c, 0.1f, 0, false, false); check(c.Wanted(), "paths: a game without an upscaler, at once", none); }
		{ Control c; frames(c, 7, 0, true, false); const bool early = c.Wanted(); frames(c, 2, 0, true, false); check(!early && c.Wanted(), "paths: started in TAA, after a while", none); }
		{ Control c; frames(c, 60, 1, true, true); check(!c.Wanted(), "paths: never while DLSS works", none); }
		{
			// How many frames are shown for one of the game's: by markers, with each multiplier, and when it changes.
			using OptiShadeShown::Count;
			const auto run = [](Count &c, float seconds, float gameRate, unsigned int each, bool markers) {
				const float step = 1.0f / (gameRate * each);
				unsigned int n = 0;
				for (float t = 0; t < seconds; t += step, ++n)
				{
					if (markers && n % each == 0)
						c.GameFrame();
					c.Shown(step);
				}
			};
			for (unsigned int each = 1; each <= 6; ++each)
			{
				Count c;
				run(c, 3, 45, each, true);
				check(c.Per() == each, "shown: each multiplier is seen", none);
			}
			// A lock of the game's own frame rate: the menu asks for the lock times the frames shown, and the limiter gives the
			// lock back at every multiplier (30 with 3x was 15). Match my screen never shows more than its limit.
			for (unsigned int each = 1; each <= 6; ++each)
			{
				const double game = 1e9 / OptiShadeShown::FrameTime(30.0f * each, each);
				check(game > 29.9 && game < 30.1, "limit: a 30 FPS lock is 30 game frames at each multiplier", none);
				const double shown = 1e9 / OptiShadeShown::FrameTime(116.0f, each) * each;
				check(shown > 115.5 && shown < 116.5, "limit: what is shown stays under the screen's rate", none);
			}
			for (unsigned int each = 1; each <= 6; ++each)
			{
				using OptiShadeShown::Presented;
				check(Presented(each * 40, 40) == float(each) && Presented(each, 40) == float(each), "presented: both ways it can be told", none);
			}
			check(OptiShadeShown::Presented(0, 40) == 0.0f && OptiShadeShown::Presented(3, 4) == 0.0f && OptiShadeShown::Presented(20, 40) == 0.0f && OptiShadeShown::Presented(400, 40) == 0.0f, "presented: nothing said when it isn't clear", none);
			check(OptiShadeShown::FrameTime(0.0f, 3) == 0 && OptiShadeShown::FrameTime(60.0f, 0) == OptiShadeShown::FrameTime(60.0f, 1), "limit: none, and no frame generation", none);
			{ Count c; run(c, 3, 30, 3, true); run(c, 3, 60, 1, true); check(c.Per() == 1, "shown: frame generation off again", none); }
			{ Count c; run(c, 3, 90, 1, false); check(c.Per() == 1, "shown: no markers, every frame is the game's", none); }
			{ Count c; run(c, 3, 30, 4, true); c.Shown(5.0); check(c.Per() == 4, "shown: a pause changes nothing", none); run(c, 3, 30, 4, true); check(c.Per() == 4, "shown: the same after a pause", none); }
		}
		{ Control c; frames(c, 20, 1, true, true); frames(c, 2, 0, true, false); const bool early = c.Wanted(); frames(c, 2, 0, true, false); check(!early && c.Wanted(), "paths: let go, soon after", none); }
		{ Control c; frames(c, 20, 1, true, true); frames(c, 25, 1, true, false); const bool early = c.Wanted(); frames(c, 10, 1, true, false); check(!early && c.Wanted(), "paths: only not used, later", none); }
		{ Control c; frames(c, 20, 0, true, false); c.Used(); check(!c.Wanted(), "paths: DLSS again, at once", none); }
		{ Control c; frames(c, 20, 1, true, true); c.Frame(600, 1, true); check(!c.Wanted(), "paths: minimised isn't time", none); }
	}
	// The memory guard: a game, the model's passes and what Windows lets them have.
	{
		struct Memory
		{
			OptiShadeMemory::Control control;
			float game = 4000, pass = 800, budget = 8000;
			unsigned passes = 2;
			double now = 100;
			int changes = 0, last = 0;
			std::mt19937 random { 5 };
			float used() const
			{
				const float f = control.Factor();
				const unsigned n = (std::min)(passes, control.Passes());
				return game + n * (240 + (pass - 240) * f * f);
			}
			void seconds(int count, bool working = true)
			{
				for (int i = 0; i < count; ++i)
				{
					now += 1;
					OptiShadeMemory::Input in;
					in.now = now;
					in.used = used() + std::uniform_real_distribution<float>(-20, 20)(random);
					in.budget = budget;
					in.working = working;
					in.passes = passes;
					control.Tick(in);
					if (control.StepNow() != last)
						++changes;
					last = control.StepNow();
				}
			}
		};
		Run none;
		{
			using OptiShadeMemory::PassesThatFit;
			const unsigned long long qhd = 2560ull * 1440;
			check(PassesThatFit(3, 0, 6000, 14700, qhd) == 3, "memory: every pass with room", none);
			check(PassesThatFit(2, 1, 12912, 14700, qhd) == 2 && PassesThatFit(3, 2, 13855, 14700, qhd) == 2, "memory: the pass that would take the game to its limit isn't made", none);
			check(PassesThatFit(3, 3, 14600, 14700, qhd) == 3, "memory: passes already made stay", none);
			check(PassesThatFit(2, 0, 14600, 14700, qhd) == 1, "memory: always one", none);
			check(PassesThatFit(3, 0, -1, -1, qhd) == 3, "memory: not known, nothing held", none);
		}
		{ Memory m; m.seconds(600); check(m.changes == 0, "memory: nothing happens with room", none); }
		{ Memory m; m.game = 6450; m.seconds(600); check(m.changes == 1 && m.control.Passes() == 1 && m.control.Factor() == 1.0f && m.used() < m.budget, "memory: a pass goes first", none); }
		{ Memory m; m.passes = 1; m.game = 7350; m.seconds(300); check(m.control.Factor() < 1.0f && m.used() < m.budget && m.changes == 1, "memory: one pass, the size goes", none); }
		{ Memory m; m.game = 9000; m.seconds(300); check(m.control.Spent() && m.control.StepNow() == OptiShadeMemory::LAST, "memory: says when it can't", none); }
		{ Memory m; m.game = 6450; m.seconds(120); m.game = 4000; m.seconds(200); check(m.control.StepNow() == 0, "memory: comes back with room", none); }
		{ Memory m; m.game = 9000; m.seconds(3); m.game = 4000; m.seconds(100); check(m.changes == 0, "memory: a moment over is nothing", none); }
		{ Memory m; m.game = 9000; m.seconds(100, false); check(m.changes == 0, "memory: not without the model", none); }
		{
			int restless = 0, wrong = 0;
			std::mt19937 random { 9 };
			const auto pick = [&](float a, float b) { return std::uniform_real_distribution<float>(a, b)(random); };
			for (int i = 0; i < 2000; ++i)
			{
				Memory m; m.random.seed(i);
				m.budget = pick(5000, 23000); m.game = m.budget * pick(0.5f, 1.05f); m.pass = pick(300, 1000); m.passes = 1 + i % 3;
				m.seconds(900);
				restless += m.changes > 8;
				wrong += m.used() > m.budget + 40 && !m.control.Spent();
			}
			check(restless * 100 <= 2000, "memory: kept changing " + std::to_string(restless), none);
			check(wrong * 200 <= 2000, "memory: over without saying so " + std::to_string(wrong), none);
		}
	}
	std::printf(failed ? "%d failed\n" : "all passed\n", failed);
	return failed ? 1 : 0;
}
