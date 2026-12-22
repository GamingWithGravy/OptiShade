// Two threads placing hooks at once, with the hook library Fusion Engine uses. First as it was before 1.0.150's fix:
// the hook that couldn't come off is placed on itself and calls itself (Microsoft Flight Simulator 2024 crashed that way
// as Streamline started, on an AMD card, twice in a log). Then with the fix.

#include <windows.h>
#include <detours.h>

#include <atomic>
#include <cstdio>
#include <thread>

// The library itself, without OptiShade's part.
static LONG raw_begin() { return (::DetourTransactionBegin)(); }
static LONG raw_commit() { return (::DetourTransactionCommit)(); }

using Function = int (*)(int);
extern "C" __declspec(dllexport) __declspec(noinline) int plugin(int value)
{
	volatile int kept = value;
	return kept * 2 + static_cast<int>(GetCurrentThreadId() * 0);
}

static Function original = nullptr;
static int depth = 0, deepest = 0;
static __declspec(noinline) int hook(int value)
{
	deepest = depth > deepest ? depth : deepest;
	if (depth > 200) // in the game: until the stack ran out
		return -1;
	++depth;
	const int result = original(value);
	--depth;
	return result + 1;
}

static int failed = 0, checks = 0;
static void check(bool ok, const char *what)
{
	++checks;
	if (!ok)
	{
		++failed;
		std::printf("FAIL %s\n", what);
	}
}
static Function target()
{
	return reinterpret_cast<Function>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(nullptr), "plugin")));
}

// Another thread in the middle of placing its hooks.
struct Other
{
	std::atomic_bool started { false }, done { false };
	std::thread thread;
	explicit Other(DWORD holds) : thread([this, holds] {
		raw_begin();
		started = true;
		for (DWORD waited = 0; waited < holds && !done; waited += 5)
			Sleep(5);
		raw_commit();
	})
	{
		while (!started)
			Sleep(0);
	}
	void end()
	{
		done = true;
		if (thread.joinable())
			thread.join();
	}
	~Other() { end(); }
};

static LONG raw_place()
{
	original = target();
	raw_begin();
	DetourUpdateThread(GetCurrentThread());
	DetourAttach(&reinterpret_cast<PVOID &>(original), reinterpret_cast<PVOID>(hook));
	return raw_commit();
}
static LONG raw_take()
{
	raw_begin();
	DetourUpdateThread(GetCurrentThread());
	DetourDetach(&reinterpret_cast<PVOID &>(original), reinterpret_cast<PVOID>(hook));
	return raw_commit();
}
static LONG take()
{
	DetourTransactionBegin();
	DetourUpdateThread(GetCurrentThread());
	DetourDetach(&reinterpret_cast<PVOID &>(original), reinterpret_cast<PVOID>(hook));
	return DetourTransactionCommit();
}
static int call(int value)
{
	depth = deepest = 0;
	volatile Function function = target();
	return function(value);
}

int main()
{
	check(!OptiShadeDetours::AlreadyHooked(reinterpret_cast<void *>(target()), reinterpret_cast<void *>(hook)), "not hooked at first");
	check(raw_place() == NO_ERROR && call(5) == 11 && deepest == 0, "a hook placed once works");
	check(OptiShadeDetours::AlreadyHooked(reinterpret_cast<void *>(target()), reinterpret_cast<void *>(hook)), "seen as hooked");
	const Function good = original;

	// As it was: off fails with the number in the player's log, then the hook goes on itself.
	{
		Other other(1000);
		check(raw_take() == ERROR_INVALID_OPERATION, "taking it off is refused while another thread places hooks (10DD)");
	}
	const LONG twice = raw_place();
	const int looped = call(5);
	std::printf("before the fix: placed again with result %ld, the hook called itself %d times\n", twice, deepest);
	check(twice == NO_ERROR && deepest > 200, "the crash is the hook calling itself");
	(void)looped;
	// Back to one hook.
	check(raw_take() == NO_ERROR, "the second one comes off");
	original = good;
	check(call(5) == 11 && deepest == 0, "one hook again");

	// The fix, 1: it waits for the other thread.
	static std::atomic<DWORD> waited { 0 };
	static std::atomic_int told { 0 };
	OptiShadeDetours::said = [](DWORD ms, bool worked) { waited = ms; if (worked) ++told; };
	{
		Other other(120);
		check(take() == NO_ERROR, "taking it off waits for the other thread");
	}
	check(told == 1 && waited >= 60 && waited < 1000, "and says so");
	check(call(5) == 10, "the hook is off");
	check(!OptiShadeDetours::AlreadyHooked(reinterpret_cast<void *>(target()), reinterpret_cast<void *>(hook)), "seen as off");

	// 2: a hook that is in place already is left alone (what Streamline's hooks ask first).
	check(raw_place() == NO_ERROR, "on again");
	for (int again = 0; again < 3; ++again)
		if (!OptiShadeDetours::AlreadyHooked(reinterpret_cast<void *>(target()), reinterpret_cast<void *>(hook)))
			raw_place();
	check(call(5) == 11 && deepest == 0, "loaded again three times: still one hook");

	// 3: never forever, and a thread that never ends isn't waited for twice.
	{
		Other other(60000);
		const ULONGLONG start = GetTickCount64();
		check(DetourTransactionBegin() == ERROR_INVALID_OPERATION, "gives up in the end");
		const ULONGLONG first = GetTickCount64() - start;
		check(first >= OptiShadeDetours::LongestWait && first < OptiShadeDetours::LongestWait + 1000, "after two seconds");
		const ULONGLONG second = GetTickCount64();
		check(DetourTransactionBegin() == ERROR_INVALID_OPERATION && GetTickCount64() - second < 200, "and doesn't wait again");
		other.end();
	}
	check(DetourTransactionBegin() == NO_ERROR, "works again afterwards");
	const ULONGLONG own = GetTickCount64();
	check(DetourTransactionBegin() == ERROR_INVALID_OPERATION && GetTickCount64() - own < 200, "never waits for itself");
	check(DetourTransactionAbort() == NO_ERROR, "ended");

	// 4: many threads taking the hook off and placing it while the function is called.
	std::atomic_int wrong { 0 };
	std::thread threads[8];
	for (std::thread &thread : threads)
		thread = std::thread([&wrong] {
			for (int round = 0; round < 300; ++round)
			{
				const OptiShadeDetours::Turn turn;
				if (OptiShadeDetours::AlreadyHooked(reinterpret_cast<void *>(target()), reinterpret_cast<void *>(hook)))
				{
					if (round % 3 == 0 && take() != NO_ERROR)
						++wrong;
				}
				else
				{
					original = target();
					DetourTransactionBegin();
					DetourUpdateThread(GetCurrentThread());
					DetourAttach(&reinterpret_cast<PVOID &>(original), reinterpret_cast<PVOID>(hook));
					if (DetourTransactionCommit() != NO_ERROR)
						++wrong;
				}
				const int result = call(5);
				if (deepest != 0 || (result != 10 && result != 11))
					++wrong;
			}
		});
	for (std::thread &thread : threads)
		thread.join();
	check(wrong == 0, "eight threads, 2400 rounds, never more than one hook");

	std::printf("%d checks, %d failed\n", checks, failed);
	return failed ? 1 : 0;
}
