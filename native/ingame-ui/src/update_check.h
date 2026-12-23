// Is there a newer OptiShade, or does this game still have older OptiShade files? Looked at once each time a game
// starts, about a minute in, on a thread of its own. It only reads the newest version's number from OptiShade's GitHub
// page and sends nothing about the player; nothing is downloaded or changed. Off with the launcher's "Look for updates"
// setting, and when the launcher hasn't left its note (in-game.ini in its data folder) at all.
#pragma once

#include <filesystem>
#include <string>

namespace optishade::updates
{
	constexpr const char *REPOSITORY = "GamingWithGravy/OptiShade";
	constexpr unsigned long long WAIT_MS = 60000;

	// What the launcher left for games: its version, the player's setting, and whether this game's files are older.
	struct Info
	{
		std::string launcher;
		bool look = false;
		bool behind = false;
	};
	// What was found. `latest` is empty when nothing newer is known.
	struct State
	{
		std::string launcher;
		std::string latest;
		bool behind = false;
	};
	enum class Notice { none, update, files };

	// "1.0.156" out of the address GitHub sends the newest release's page to; empty for anything else.
	std::string version_in(const std::string &address);
	bool valid(const std::string &version);
	bool newer(const std::string &version, const std::string &than);
	Info read_info(const std::filesystem::path &file, const std::wstring &game);
	// Which notice is due, given the versions the player was already told about.
	Notice due(const State &state, const std::string &toldUpdate, const std::string &toldFiles);

	// Asks GitHub (waits for the answer: never on the game's own threads). Empty when it can't be reached.
	std::string ask_latest();
	// Starts the look on its own thread; `game` is this game's mark in OptiShade.ini.
	void start(const std::wstring &game);
	// True once, when the look is done.
	bool finished(State &out);
#ifdef OPTISHADE_MENU_TEST
	void test_result(const State &state);
#endif
}
