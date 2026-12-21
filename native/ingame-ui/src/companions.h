// Other programs players run beside the game that change how it runs (they are their own programs; OptiShade only looks
// at their names in Windows' list of running programs, now and then, and keeps nothing).
#pragma once

#include <string>

namespace optishade::companions
{
	enum class Tool
	{
		autoFps,    // MSFS AutoFPS: changes detail settings and caps the sim's frame rate
		glassOut,   // GlassOut: streams cockpit panels
		ofxr,       // OFXR Bridge: VR frame generation
		rtss,       // RivaTuner Statistics Server: frame rate readouts and limits
		lossless,   // Lossless Scaling: frame generation of its own
	};

	// Looked at again at most every 15 seconds.
	bool running(Tool tool);
	// "AutoFPS, RTSS", for the log; empty when none.
	std::string names();
}
