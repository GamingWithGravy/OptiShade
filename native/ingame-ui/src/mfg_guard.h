// Frame generation's multiplier against the game's own frame rate. Generated frames fill the gaps between the game's
// real ones; with too few real frames for the multiplier (6x on a 60 Hz screen leaves 10 real frames a second) the
// game feels slow and delayed, however smooth the counter looks.
//
// So that it never shows as flicker or a picture that keeps changing: one change, straight to the highest multiplier
// that leaves enough real frames, after 10 steady seconds below (never in the first minute, a loading screen or a
// pause), at most once a session, never below 2x and never back up by itself. A multiplier the player picks again
// afterwards is theirs.
//
// Only with the player's own switch on ("Adjust OptiMFG automatically", off by default), and never in Follow game, where
// the multiplier is the game's.
#pragma once

namespace optishade::mfgguard
{
	// Frames a second: the game's own, and those shown. Both 0 when they aren't known.
	struct Rates { double game = 0.0, shown = 0.0; };

	// What the menu counts depends on who makes the frames. Players' logs, against neural rendering (once a game frame):
	//   the game's own frame generation with OptiMFG, and Fusion Engine's XeSS one: every frame shown (2x 2.00, 4x 4.00,
	//   6x 6.00; X-Plane 12 2.00 and 3.00);
	//   Fusion Engine's own NVIDIA one (Microsoft Flight Simulator 2020): only the game's (1.00 with 2 shown).
	// each: frames shown for each of the game's.
	inline Rates rates(double counted, double each, bool countsGameFrames)
	{
		if (!(counted > 1.0) || !(each >= 1.0))
			return {};
		return countsGameFrames ? Rates { counted, counted * each } : Rates { counted / each, counted };
	}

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

	// The multiplier to change to, or 0: too few real frames first, then more frames than the screen shows (`enough`: how
	// many for each real one fill it, 0 when it isn't over; see monitor::enough_frames).
	inline int adjust(bool wanted, bool followsGame, int multiplier, double gameFps, double shownFps, int enough)
	{
		if (!wanted || followsGame)
			return 0;
		if (const int few = choose(multiplier, gameFps, shownFps))
			return few;
		return enough >= 2 && enough < multiplier ? enough : 0;
	}

	constexpr unsigned long long HOLD_MS = 10000;   // steady below for this long
	constexpr unsigned long long START_MS = 60000;  // not in the first minute (loading)

	// Looked at every half second or so; the multiplier to set, once, or 0.
	class Watch
	{
	public:
		int look(bool wanted, bool followsGame, int multiplier, double gameFps, double shownFps, int enough, unsigned long long now)
		{
			if (!_seen)
			{
				_seen = true;
				_started = now;
			}
			// Turned on (again): it may change the multiplier once.
			if (wanted != _wanted)
			{
				_wanted = wanted;
				_done = _holding = false;
			}
			if (_done || now - _started < START_MS)
				return 0;
			const int target = adjust(wanted, followsGame, multiplier, gameFps, shownFps, enough);
			// Steady: the same multiplier for the whole hold (a loading screen, a pause or a test starts it again).
			if (target == 0 || !_holding || multiplier != _multiplier)
			{
				_holding = target != 0;
				_multiplier = multiplier;
				_since = now;
				return 0;
			}
			if (now - _since < HOLD_MS)
				return 0;
			_done = true;
			return target;
		}

	private:
		bool _seen = false, _wanted = false, _done = false, _holding = false;
		int _multiplier = 0;
		unsigned long long _started = 0, _since = 0;
	};
}
