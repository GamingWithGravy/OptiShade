// Short in-game notices (snapshot saved, look swapped, ...). They show in the
// bottom-right corner (or at the top, for a snapshot) whether or not the menu is open, then fade away.
#pragma once

#include <algorithm>
#include <string>

namespace optishade::toast
{
	enum class Kind { info, success, problem, warning };

	// Safe to call from any thread.
	void show(Kind kind, std::string title, std::string detail = {}, bool top = false);

	// Time on screen: long enough to notice it and read it while playing. Chinese, Japanese and Korean say more with each
	// character, so those count for more.
	inline float seconds(const std::string &title, const std::string &detail)
	{
		float letters = 0.0f;
		for (const std::string *text : { &title, &detail })
			for (const char c : *text)
			{
				const unsigned char b = static_cast<unsigned char>(c);
				if ((b & 0xC0) != 0x80)
					letters += b >= 0xE3 && b < 0xF0 ? 2.5f : 1.0f;
			}
		return std::clamp(2.0f + letters / 14.0f, 3.5f, 18.0f);
	}

	// Called once per frame from the overlay, after the menu.
	void draw();

	// True while a notice is showing (Fusion Engine then starts an ImGui frame for it).
	bool active();
}
