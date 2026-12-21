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
	std::printf("%s: %d failed\n", failures ? "FAILED" : "passed", failures);
	return failures ? 1 : 0;
}
