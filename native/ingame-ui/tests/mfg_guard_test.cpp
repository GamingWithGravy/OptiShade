// Frame generation's multiplier guard (src/mfg_guard.h): what it changes to, in one step, and when it leaves it alone.
#include "../src/mfg_guard.h"

#include <cstdio>

static int failures = 0;

static void expect(bool ok, const char *what)
{
	if (!ok)
	{
		++failures;
		std::printf("FAIL %s\n", what);
	}
}

int main()
{
	using namespace optishade::mfgguard;
	// A tester's 6x with 60 frames reaching the screen: 10 real. One change, straight to 2x (30 real).
	expect(choose(6, 10.0, 60.0) == 2, "6x at 10 FPS (60 shown) goes straight to 2x");
	// 144 Hz screen full, 6x with 24 real: 4x leaves 36 (needs 40), 3x leaves 48 (needs 30): 3x.
	expect(choose(6, 24.0, 144.0) == 3, "6x at 24 FPS (144 shown) goes to 3x");
	// 120 shown at 4x with 30 real: 3x leaves 40 (needs 30): 3x.
	expect(choose(4, 30.0, 120.0) == 3, "4x at 30 FPS (120 shown) goes to 3x");
	// Enough real frames: left alone (X-Plane at 40 FPS with 3x, MSFS at 45 with 4x, 6x at 60).
	expect(choose(3, 40.0, 120.0) == 0, "3x at 40 FPS stays");
	expect(choose(4, 45.0, 180.0) == 0, "4x at 45 FPS stays");
	expect(choose(6, 60.0, 360.0) == 0, "6x at 60 FPS stays");
	// 2x is never changed; no reading yet changes nothing.
	expect(choose(2, 10.0, 20.0) == 0, "2x is kept");
	expect(choose(6, 0.0, 0.0) == 0, "no frame rate yet: kept");
	// No shown reading: estimated from the game's frames and the multiplier.
	expect(choose(6, 10.0, 0.0) == 2, "6x at 10 FPS, shown unknown: 2x");
	expect(needed(2) == 25 && needed(3) == 30 && needed(6) == 60, "what each needs");
	// Only with the player's switch on, and never in Follow game.
	expect(adjust(false, false, 6, 10.0, 60.0, 0) == 0, "switch off: 6x at 10 FPS is left alone");
	expect(adjust(false, false, 4, 60.0, 240.0, 3) == 0, "switch off: more than the screen shows is left alone");
	expect(adjust(true, true, 6, 10.0, 60.0, 2) == 0, "Follow game is left alone");
	expect(adjust(true, false, 6, 10.0, 60.0, 0) == 2, "switch on: too few real frames");
	expect(adjust(true, false, 4, 60.0, 240.0, 3) == 3, "switch on: a 60 FPS lock at 4x on a 144 Hz screen goes to 3x");
	expect(adjust(true, false, 3, 60.0, 180.0, 0) == 0, "switch on: nothing wrong, nothing changed");
	expect(adjust(true, false, 2, 100.0, 200.0, 2) == 0, "switch on: 2x is kept");
	// What the menu counts, from players' logs.
	const auto near = [](double a, double b) { return a > b - 0.01 && a < b + 0.01; };
	Rates r = rates(120.0, 4, false);
	expect(near(r.game, 30.0) && near(r.shown, 120.0), "OptiMFG 4x: 120 counted are 30 real and 120 shown");
	r = rates(90.0, 3, false);
	expect(near(r.game, 30.0) && near(r.shown, 90.0), "XeSS 3x in X-Plane: 90 counted are 30 real");
	r = rates(36.0, 2, true);
	expect(near(r.game, 36.0) && near(r.shown, 72.0), "Fusion Engine's NVIDIA 2x: 36 counted are the game's");
	r = rates(60.0, 1, false);
	expect(near(r.game, 60.0) && near(r.shown, 60.0), "no frame generation: the same");
	r = rates(0.0, 4, false);
	expect(r.game == 0.0 && r.shown == 0.0, "nothing counted: not known");

	// Over time: half a second a look. When it changes the multiplier, and to what (0: never in ten minutes).
	struct Change { int to = 0; unsigned long long at = 0; int times = 0; };
	const auto play = [&](bool wanted, bool follows, int multiplier, double game, double shown, int enough, unsigned long long pauseEvery = 0) {
		Watch watch;
		Change c;
		for (unsigned long long t = 5000; t < 605000; t += 500)
		{
			const bool paused = pauseEvery && t % pauseEvery == 0;
			const int to = paused ? watch.look(wanted, false, 0, 0, 0, 0, t) : watch.look(wanted, follows, multiplier, game, shown, enough, t);
			if (to) { c.to = to; c.at = t - 5000; ++c.times; }
		}
		return c;
	};
	Change c = play(true, false, 6, 10, 60, 0);
	expect(c.to == 2 && c.times == 1 && c.at >= START_MS + HOLD_MS && c.at <= START_MS + HOLD_MS + 1000, "on: once, after the first minute and ten steady seconds");
	expect(play(false, false, 6, 10, 60, 2).times == 0, "off: never");
	expect(play(true, true, 6, 10, 60, 2).times == 0, "Follow game: never");
	expect(play(true, false, 4, 60, 240, 3).to == 3, "on: more than the screen shows");
	expect(play(true, false, 4, 60, 240, 0).times == 0, "on: nothing wrong, never");
	expect(play(true, false, 6, 10, 60, 0, 8000).times == 0, "on: never steady for ten seconds, never");
	{
		Watch watch;
		int times = 0;
		for (unsigned long long t = 1; t < 400000; t += 500)
			times += watch.look(t < 150000 || t > 200000, false, 6, 10, 60, 0, t) != 0;
		expect(times == 2, "turned off and on again: once more");
	}
	std::printf("%s: %d failed\n", failures ? "FAILED" : "passed", failures);
	return failures ? 1 : 0;
}
