// Frame generation's multiplier against the game's own frame rate. Generated frames fill the gaps between the game's
// real ones; with too few real frames for the multiplier (6x on a 60 Hz screen leaves 10 real frames a second) the
// game feels slow and delayed, however smooth the counter looks.
//
// So that it never shows as flicker or a picture that keeps changing: one change, straight to the highest multiplier
// that leaves enough real frames, after 10 steady seconds below (never in the first minute, a loading screen or a
// pause), at most once a session, never below 2x and never back up by itself. A multiplier the player picks again
// afterwards is theirs.
#pragma once

namespace optishade::mfgguard
{
	// Real frames a second each multiplier needs: 2x 25, then 10 for each more (3x 30, 4x 40, 5x 50, 6x 60).
	inline int needed(int multiplier) { return multiplier <= 2 ? 25 : multiplier * 10; }

	// The multiplier to change to, or 0 to keep it. shownFps: frames reaching the screen now; the same number of frames
	// with a lower multiplier leaves more of them real (shown / multiplier), which is what the choice is made from.
	inline int choose(int multiplier, double gameFps, double shownFps)
	{
		if (multiplier < 3 || !(gameFps > 1.0) || gameFps >= needed(multiplier))
			return 0;
		const double shown = shownFps > gameFps ? shownFps : gameFps * multiplier;
		for (int m = multiplier - 1; m > 2; --m)
			if (shown / m >= needed(m))
				return m;
		return 2;
	}

	constexpr unsigned long long HOLD_MS = 10000;   // steady below for this long
	constexpr unsigned long long START_MS = 60000;  // not in the first minute (loading)
}
