// Monitoring: frame rate and hardware readings, read inside the game process.
// NVIDIA GPUs are read through the driver's own management library (nvml.dll);
// CPU load and memory come from Windows. Nothing runs outside the game.
#pragma once

#include <cstdint>
#include <string>

namespace optishade
{
	struct Settings;

	namespace monitor
	{
		struct Readings
		{
			float fps = 0.0f;
			float frameMs = 0.0f;
			float shownFps = 0.0f;         // frames shown a second: fps, times what frame generation is known to add
			float shownMs = 0.0f;
			float worstMs = 0.0f;          // slowest frame in the last second
			bool gpuKnown = false;         // an NVIDIA GPU was read
			std::string gpuName;
			int gpuTemp = -1, gpuUse = -1, gpuClock = -1, memClock = -1, gpuPower = -1;
			uint64_t vramUsed = 0, vramTotal = 0;
			int cpuUse = -1;
			uint64_t ramUsed = 0, ramTotal = 0;
		};

		// The screen the game is on, in pictures a second; 0 when Windows doesn't say.
		int screen_rate();
		// How many frames for each of the game's are enough to fill the screen, when `shown` a second at
		// `multiplier` is more than it can show; 0 when it isn't.
		unsigned int enough_frames(double shown, unsigned int multiplier, int screen);
		// Once per presented frame.
		void tick(const Settings &settings);
		// Read the hardware (power above all) even with the readout off, while something measures it: the benchmark.
		void keep_reading(bool on);
		const Readings &readings();
		// Why GPU readings are missing (empty when they're there).
		void frames_shown(float each); // frames shown for each one counted here (0 or 1: the same)
		std::string fps_line(const Settings &settings, double fps, double frameMs); // the FPS counter's text
	const char *gpu_note();

		// The on-screen readout, drawn with the notices. True when anything is shown.
		bool overlay_wanted(const Settings &settings);
		// movable: the menu is open, so the readout can be dragged and resized.
		void draw_overlay(Settings &settings, bool movable);
	}
}
