// What OptiShade's X-Plane plugin writes and Fusion Engine's X-Plane path reads: the last camera
// and aircraft positions, in a block of memory only this process and its own user can open. Nothing
// is sent anywhere and nothing is written into X-Plane. The same text is in Fusion Engine's patch.
#pragma once

#include <cstdint>

namespace optishade_xplane
{
	constexpr uint32_t MAGIC = 0x5058534F; // "OSXP"
	constexpr uint32_t VERSION = 2;
	constexpr uint32_t ENTRIES = 256;

	struct Camera
	{
		uint32_t sequence;        // 1, 2, 3 ...; 0 while it is being written
		int32_t cycle;            // X-Plane's own frame number
		int64_t time;             // QueryPerformanceCounter
		float world[16];          // sim/graphics/view/world_matrix, column by column
		float projection[16];     // sim/graphics/view/projection_matrix_3d
		float position[3];        // the camera, as X-Plane reports it
		float angles[3];          // pitch, heading, roll in degrees
		float fov;
		int32_t viewType;
		int32_t reverseZ;
		int32_t paused;
		int32_t width, height;
		int32_t external;         // the view is outside the aircraft
		double aircraft[3];       // sim/flightmodel/position/local_x, y, z
		float attitude[3];        // pitch, heading, roll of the aircraft in degrees
		float head[3];            // the pilot's head in the aircraft, metres
		float headAngles[3];      // pitch, heading, roll of the head in the aircraft
		float span, length, aboveGround;
		uint32_t reserved;
	};

	struct Share
	{
		uint32_t magic, version, entrySize, entries;
		volatile uint32_t sequence[2]; // the newest entry's: 0 the flight loop's, 1 as the frame is drawn
		uint32_t mainThread;           // X-Plane's plugin functions may only be called from this one
		volatile uint32_t wanted;      // GetTickCount of Fusion Engine's last wish for the second kind
		void *unused;                  // always empty: X-Plane's functions are only called while X-Plane calls the plugin
		Camera camera[2][ENTRIES];
	};

	// "Local\OptiShadeXPlane-<process id>"
	constexpr const wchar_t *NAME_FORMAT = L"Local\\OptiShadeXPlane-%lu";
}
