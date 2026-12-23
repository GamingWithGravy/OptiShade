// The multiplier picked in the menu for the game's own frame generation on RTX 20 and 30 (Fusion Engine's
// misc/optishade_game_frames.h): what is asked for, how the most is learnt, and how often the log is written.
#define NOMINMAX
#include <misc/optishade_game_frames.h>
#include <cstdio>

using namespace OptiShadeGameFrames;

static int checks = 0, failed = 0;
static void check(bool ok, const char *name)
{
	++checks;
	if (!ok)
	{
		++failed;
		std::printf("FAIL %s\n", name);
	}
}

int main()
{
	check(Pick(0, 1, 3, false) == 1, "nothing picked: the game's own");
	check(Pick(3, 1, 3, false) == 3, "4x in place of the game's 2x");
	check(Pick(1, 3, 3, false) == 1, "2x in place of the game's 4x");
	check(Pick(5, 1, 3, false) == 3, "never above the most");
	check(Pick(3, 1, 0, false) == 1, "the most isn't known: the game's own");
	check(Pick(3, 2, 3, true) == 2, "not taken: the game's own");
	check(!EngineLoaded() && !Live(), "without the RTX 20/30 engine there is nothing to change");
	Maximum(0);
	Maximum(9);
	check(maximum == 0, "numbers that can't be are ignored");
	check(AskMaximum() && !AskMaximum(), "asked once in two seconds");
	Maximum(3);
	check(maximum == 3 && !AskMaximum(), "not asked again once known");
	check(Changed(3, 1, 3, 0) && !Changed(3, 1, 3, 0) && Changed(2, 1, 2, 0), "one line for each change");
	int lines = 2;
	for (int i = 0; i < 200; ++i)
		lines += Changed(i % 5, 1, i % 3, 0);
	check(lines == 60, "60 lines at most");
	std::printf("%d checks, %d failed\n", checks, failed);
	return failed ? 1 : 0;
}
