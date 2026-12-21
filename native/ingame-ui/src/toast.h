// Short in-game notices (snapshot saved, look swapped, ...). They show in the
// bottom-right corner (or at the top, for a snapshot) whether or not the menu is open, then fade away.
#pragma once

#include <string>

namespace optishade::toast
{
	enum class Kind { info, success, problem, warning };

	// Safe to call from any thread.
	void show(Kind kind, std::string title, std::string detail = {}, bool top = false);

	// Called once per frame from the overlay, after the menu.
	void draw();

	// True while a notice is showing (Fusion Engine then starts an ImGui frame for it).
	bool active();
}
