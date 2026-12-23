// The in-game update look (src/update_check.h): which addresses and versions count, what the launcher's note says and
// when a notice is due. With --online it asks GitHub once and prints the newest version.
#include "../src/update_check.h"

#include <windows.h>

#include <cstdio>
#include <cstring>
#include <fstream>

static int checks = 0, failures = 0;
static void expect(bool ok, const char *what)
{
	++checks;
	if (!ok) { ++failures; std::printf("FAIL %s\n", what); }
}

int main(int argc, char **argv)
{
	using namespace optishade::updates;
	if (argc > 1 && std::strcmp(argv[1], "--online") == 0)
	{
		const std::string latest = ask_latest();
		std::printf("newest: %s\n", latest.empty() ? "(no answer)" : latest.c_str());
		// The whole look as in a game: its own thread, with the note in %LOCALAPPDATA%\\OptiShade 1.0.
		start(L"abc123");
		State state;
		bool done = false;
		for (int i = 0; i < 300 && !(done = finished(state)); ++i)
			Sleep(100);
		std::printf("look: %s, launcher %s, newer %s, behind %d\n", done ? "done" : "not done", state.launcher.c_str(), state.latest.empty() ? "-" : state.latest.c_str(), state.behind);
		return latest.empty() || !done ? 1 : 0;
	}
	const std::string page = "https://github.com/GamingWithGravy/OptiShade/releases/tag/v";
	expect(version_in(page + "1.0.156") == "1.0.156", "the newest release's page");
	expect(version_in(page + "1.0.156/x").empty() && version_in(page + "1.0").empty() && version_in(page).empty() && version_in(page + "1.0.156-beta").empty(), "anything after or missing in the version");
	expect(version_in("https://example.com/GamingWithGravy/OptiShade/releases/tag/v9.9.9").empty(), "another site");
	expect(version_in("https://github.com/someone/OptiShade/releases/tag/v9.9.9").empty(), "someone else's repository");
	expect(version_in("https://github.com/GamingWithGravy/OptiShade/releases").empty() && version_in("").empty(), "no release");
	expect(newer("1.0.156", "1.0.155") && newer("1.0.1000", "1.0.999") && newer("1.1.0", "1.0.999") && newer("2.0.0", "1.9.9"), "newer versions");
	expect(!newer("1.0.155", "1.0.155") && !newer("1.0.99", "1.0.155") && !newer("", "1.0.155") && !newer("1.0.156", ""), "same, older and unknown versions");

	const auto file = std::filesystem::current_path() / L"update-check-test.ini";
	const auto note = [&](const char *text) { std::ofstream(file, std::ios::binary) << text; };
	note("[Launcher]\r\nVersion=1.0.156\r\nCheckUpdates=1\r\n[Behind]\r\nabc123=1\r\n");
	Info info = read_info(file, L"abc123");
	expect(info.launcher == "1.0.156" && info.look && info.behind, "the launcher's note is read");
	expect(!read_info(file, L"other").behind && !read_info(file, L"").behind, "another game isn't behind");
	note("[Launcher]\r\nVersion=1.0.156\r\nCheckUpdates=0\r\n");
	expect(!read_info(file, L"abc123").look, "the launcher's setting off: no look");
	note("[Launcher]\r\nVersion=?\r\nCheckUpdates=1\r\n");
	expect(!read_info(file, L"abc123").look, "a damaged note: no look");
	std::filesystem::remove(file);
	expect(!read_info(file, L"abc123").look && !read_info(file, L"abc123").behind, "no note: no look");

	expect(due({ "1.0.155", "1.0.156", false }, "", "") == Notice::update, "a newer version is told");
	expect(due({ "1.0.155", "1.0.156", false }, "1.0.156", "") == Notice::none, "only once for each version");
	expect(due({ "1.0.155", "1.0.157", false }, "1.0.156", "") == Notice::update, "and again for the next one");
	expect(due({ "1.0.155", "1.0.156", true }, "1.0.156", "") == Notice::none, "one at a time: the update first");
	expect(due({ "1.0.156", "", true }, "1.0.156", "") == Notice::files, "this game's older files are told");
	expect(due({ "1.0.156", "", true }, "", "1.0.156") == Notice::none, "once for each version too");
	expect(due({ "1.0.156", "", false }, "", "") == Notice::none, "all up to date: nothing");
	std::printf("%d checks, %d failed\n", checks, failures);
	return failures ? 1 : 0;
}
