// When the graphics memory notice shows (src/memory_watch.h), and how long a notice stays on screen (src/toast.h).
#include "../src/memory_watch.h"
#include "../src/toast.h"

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

struct Count { int logged = 0, told = 0; };

// Looks once a second, as the menu does.
static Count run(optishade::memwatch::Watch &watch, int used, int budget, bool guarding, unsigned long long &now, int seconds)
{
	Count c;
	for (int i = 0; i < seconds; ++i, now += 1000)
	{
		const auto r = watch.look(used, budget, guarding, now);
		c.logged += r.log;
		c.told += r.tell;
	}
	return c;
}

int main()
{
	using namespace optishade;
	{
		memwatch::Watch watch;
		unsigned long long now = 5000;
		Count c = run(watch, 8001, 8000, false, now, 3600);
		expect(c.told == 0, "1 MB over for an hour: the player isn't told");
		expect(c.logged == 6, "1 MB over for an hour: in the log every ten minutes");
		c = run(watch, 9000, 8000, false, now, 19);
		expect(c.told == 0, "clearly over for less than 20 seconds: nothing yet");
		c = run(watch, 7000, 8000, false, now, 5);
		c = run(watch, 9000, 8000, false, now, 19);
		expect(c.told == 0, "dipping under starts the wait again");
		c = run(watch, 9000, 8000, false, now, 3600);
		expect(c.told == 1, "clearly over for an hour: said once");
		run(watch, 7000, 8000, false, now, 60);
		c = run(watch, 9000, 8000, false, now, 3600);
		expect(c.told == 0, "over again later: not said twice in a session");
	}
	{
		memwatch::Watch watch;
		unsigned long long now = 0;
		Count c = run(watch, 9000, 8000, true, now, 600);
		expect(c.told == 0 && c.logged == 0, "the memory guard still has something to give back: quiet");
		c = run(watch, -1, 8000, false, now, 600);
		c.told += run(watch, 9000, 0, false, now, 600).told;
		expect(c.told == 0, "no reading: quiet");
		c = run(watch, 9000, 8000, false, now, 60);
		expect(c.told == 1 && c.logged == 1, "after that: said and logged");
	}
	expect(toast::seconds("Snapshot saved", "") == 3.5f, "a short notice stays as long as before");
	const float memory = toast::seconds("The game is using more graphics memory than it has", "9000 MB of 8000 MB. If it stutters or textures look blurry, lower the game's texture detail.");
	expect(memory > 11.0f && memory < 14.0f, "the memory notice can be read");
	expect(toast::seconds("", std::string(2000, 'a')) == 18.0f, "never longer than 18 seconds");
	expect(toast::seconds("\xE6\x98\xBE\xE5\xAD\x98", std::string(60, 'a')) > toast::seconds("ab", std::string(60, 'a')), "a Chinese character counts for more than a letter");
	std::printf("%s: %d failed\n", failures ? "FAILED" : "passed", failures);
	return failures ? 1 : 0;
}
