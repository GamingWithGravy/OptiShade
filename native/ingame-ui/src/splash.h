// The startup card: shown once when the game starts drawing with OptiShade,
// as proof the install is working, then fades away on its own.
#pragma once

#include <string>
#include <vector>

namespace optishade::splash
{
	struct Line
	{
		std::string label;
		std::string value;
		bool good = true; // false: shown muted (present but not running)
	};

	// Starts the card. `heading` is the main line ("Fusion Engine connected").
	void show(std::string heading, std::vector<Line> lines, std::string hint);

	// Called once per frame from the overlay.
	void draw();

	// True while the card is on screen.
	bool active();
	// Where the card ends on screen while it shows (0 when it doesn't), so notices at the top go under it.
	float bottom();
}
