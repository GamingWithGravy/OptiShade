// Developer-only stand-in for X-Plane's plugin library: just the functions OptiShade's plugin uses,
// with values the test window sets. Never shipped.
#include <windows.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace
{
	float worldMatrix[16], projectionMatrix[16], cameraValues[7], fovValue = 65.0f;
	float drawnWorld[16];    // what the DataRefs give: X-Plane's are the frame drawn last
	float aircraftValues[6]; // position, then pitch, heading, roll
	float headValues[6];     // position, then pitch, heading, roll
	int ints[4]; // view type, reverse z, paused, size (unused)
	int cycleNumber = 0;
	float (*callback)(float, float, int, void *) = nullptr;
	bool scheduled = false;
	int refs[32];
	int (*drawCall)(int, int, void *) = nullptr;
	int inside = 1; // the plugin is being started; the test window's calls count themselves
	// As X-Plane: a plugin's call that didn't come from X-Plane calling the plugin ends the game.
	void only_inside()
	{
		if (inside > 0)
			return;
		if (FILE *f = nullptr; fopen_s(&f, "bypassed.txt", "w") == 0 && f)
			std::fclose(f);
		std::abort();
	}
}

#define API extern "C" __declspec(dllexport)

API void *XPLMFindDataRef(const char *name)
{
	static const char *const names[] = { "sim/graphics/view/world_matrix", "sim/graphics/view/projection_matrix_3d", "sim/graphics/view/field_of_view_deg",
		"sim/graphics/view/view_type", "sim/graphics/view/is_reverse_float_z", "sim/time/paused", "sim/graphics/view/window_width", "sim/graphics/view/window_height",
		"sim/flightmodel/position/local_x", "sim/flightmodel/position/local_y", "sim/flightmodel/position/local_z", "sim/flightmodel/position/theta", "sim/flightmodel/position/psi", "sim/flightmodel/position/phi",
		"sim/graphics/view/pilots_head_x", "sim/graphics/view/pilots_head_y", "sim/graphics/view/pilots_head_z", "sim/graphics/view/pilots_head_the", "sim/graphics/view/pilots_head_psi", "sim/graphics/view/pilots_head_phi",
		"sim/aircraft/view/acf_size_x", "sim/aircraft/view/acf_size_z", "sim/flightmodel/position/y_agl", "sim/graphics/view/view_is_external" };
	for (int i = 0; i < 24; ++i)
		if (std::strcmp(names[i], name) == 0)
			return &refs[i];
	return nullptr;
}
API int XPLMGetDatai(void *ref)
{
	only_inside();
	// outside: an outside view (the test window's "outside"), where X-Plane's depth and motion are used.
	if (ref == &refs[23])
		return GetEnvironmentVariableW(L"OPTISHADE_TEST_OUTSIDE", nullptr, 0) > 0 ? 1 : 0;
	return ref == &refs[3] ? 1026 : ref == &refs[4] ? ints[1] : 0;
}
API float XPLMGetDataf(void *ref)
{
	only_inside();
	const int i = static_cast<int>(static_cast<int *>(ref) - refs);
	if (i >= 11 && i <= 13)
		return aircraftValues[i - 8];
	if (i >= 14 && i <= 19)
		return headValues[i - 14];
	return i == 20 ? 6.0f : i == 21 ? 8.0f : i == 22 ? 3.0f : fovValue;
}
API double XPLMGetDatad(void *ref) { only_inside(); return aircraftValues[static_cast<int *>(ref) - refs - 8]; }
API int XPLMGetDatavf(void *ref, float *out, int offset, int count)
{
	only_inside();
	const float *from = ref == &refs[0] ? drawnWorld : projectionMatrix;
	std::memcpy(out, from + offset, sizeof(float) * static_cast<size_t>(count));
	return count;
}
struct Params { int size, phase; float (*call)(float, float, int, void *); void *refcon; };
API void *XPLMCreateFlightLoop(Params *params) { callback = params->call; return &callback; }
API void XPLMDestroyFlightLoop(void *) { callback = nullptr; }
API void XPLMScheduleFlightLoop(void *, float interval, int) { scheduled = interval != 0.0f; }
API int XPLMGetCycleNumber() { only_inside(); return cycleNumber; }
API void XPLMReadCameraPosition(float *out) { std::memcpy(out, cameraValues, sizeof(cameraValues)); }
API void XPLMDebugString(const char *) {}
API int XPLMRegisterDrawCallback(int (*call)(int, int, void *), int, int, void *) { only_inside(); drawCall = call; return 1; }
API int XPLMUnregisterDrawCallback(int (*)(int, int, void *), int, int, void *) { drawCall = nullptr; return 1; }

// The test window's side.
// The flight loop runs before the frame is drawn, so the matrix it reads is the last frame's, as in X-Plane.
API void FakeDrawn()
{
	std::memcpy(drawnWorld, worldMatrix, sizeof(drawnWorld));
	++inside;
	if (drawCall)
		drawCall(50, 1, nullptr);
	--inside;
}
API void FakeFrame(const float *world, const float *projection, const float *camera, const float *aircraft, const float *head)
{
	std::memcpy(aircraftValues, aircraft, sizeof(aircraftValues));
	std::memcpy(headValues, head, sizeof(headValues));
	std::memcpy(worldMatrix, world, sizeof(worldMatrix));
	std::memcpy(projectionMatrix, projection, sizeof(projectionMatrix));
	std::memcpy(cameraValues, camera, sizeof(cameraValues));
	++cycleNumber;
	static bool started = false;
	if (!started)
	{
		started = true;
		inside = 0;
	}
	++inside;
	if (callback && scheduled)
		callback(0.016f, 0.016f, cycleNumber, nullptr);
	--inside;
}
