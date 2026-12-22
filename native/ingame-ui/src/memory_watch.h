// When to say that a game is over the graphics memory Windows lets it have. Windows moves a little in and out all the time
// and a game a few MB over runs fine, so the player is told only when it is clearly over (5%), steadily, and once a
// session. The log still gets every case, for the Troubleshooter.
#pragma once

namespace optishade::memwatch
{
	constexpr unsigned long long HOLD_MS = 20000;    // over for this long
	constexpr unsigned long long AGAIN_MS = 600000;  // in the log again after this

	struct Result { bool log = false, tell = false; };

	class Watch
	{
	public:
		// guarding: the memory guard still has something to give back, so it isn't time yet.
		Result look(int used, int budget, bool guarding, unsigned long long now)
		{
			Result r;
			const bool known = used > 0 && budget > 0 && !guarding;
			if (hold(_over, known && used > budget, now) && (!_logged || now - _loggedAt >= AGAIN_MS))
			{
				r.log = _logged = true;
				_loggedAt = now;
			}
			if (hold(_clearlyOver, known && used - budget > budget / 20, now) && !_told)
				r.tell = _told = true;
			return r;
		}

	private:
		struct Since { bool on = false; unsigned long long at = 0; };
		static bool hold(Since &s, bool on, unsigned long long now)
		{
			if (on && !s.on)
				s.at = now;
			s.on = on;
			return on && now - s.at >= HOLD_MS;
		}
		Since _over, _clearlyOver;
		bool _logged = false, _told = false;
		unsigned long long _loggedAt = 0;
	};
}
