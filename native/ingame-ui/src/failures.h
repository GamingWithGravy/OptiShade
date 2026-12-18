// Effects that failed to compile, and which of the saved looks use them.
#pragma once

#include "effects.h"

#include <filesystem>
#include <map>
#include <string>
#include <vector>

namespace optishade
{
	struct Menu;

	// The effect files a look turns on (the part after "@" in its Techniques line), in lower case.
	std::vector<std::string> effects_in_look(const std::string &text);

	class Failures
	{
	public:
		struct Item
		{
			std::string effect, reason;
			std::vector<std::filesystem::path> looks; // that turn it on
		};

		// Each frame. Looks are only read while something has failed, and again when one changes.
		void update(Menu &menu, Effects &effects);

		bool any() const { return !_items.empty(); }
		const std::vector<Item> &items() const { return _items; }
		// The failed effects a look turns on, for showing ("A.fx, B.fx"); empty when there are none.
		std::string in_look(const std::filesystem::path &look) const;
		// Whose looks: "In this look" first, then the others by name.
		std::string used_by(const Item &item, const std::filesystem::path &current, const std::filesystem::path &folder) const;

	private:
		struct Read
		{
			std::filesystem::file_time_type changed;
			std::vector<std::string> effects;
		};
		static std::wstring key(const std::filesystem::path &look);
		std::vector<Item> _items;
		std::vector<FailedEffect> _failed; // as last read
		std::map<std::wstring, std::string> _affected; // look to the failed effects it turns on
		std::map<std::filesystem::path, Read> _looks;
		std::string _known;                // what was last shown in a notice
		unsigned long long _readAt = 0;
	};

	// The card that names them (Image effects page).
	void draw_failures(Menu &menu, Effects &effects);
	// The colour of something that uses a failed effect.
	void push_failed_color();
	void pop_failed_color();
}
