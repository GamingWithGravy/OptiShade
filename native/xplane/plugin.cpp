// OptiShade's X-Plane 12 plugin ("win.xpl"): reads where the camera and the aircraft are once a frame and shares it
// with Fusion Engine in the same process (camera_share.h). It only reads documented DataRefs. It
// draws nothing, changes nothing in X-Plane, opens no window and starts no thread.
//
// X-Plane's plugin functions are looked up in the XPLM_64.dll that X-Plane has already loaded, so
// nothing of X-Plane's SDK is built in.

#include <Windows.h>
#include "camera_share.h"
#include <cstdio>
#include <cstring>

using namespace optishade_xplane;

namespace
{
	using DataRef = void *;
	using FlightLoop = void *;
	using FlightLoopCall = float (*)(float, float, int, void *);
	using DrawCall = int (*)(int, int, void *);
	constexpr int WINDOWS = 50; // X-Plane draws its windows: the frame's own camera is known by then

	struct FlightLoopParams
	{
		int structSize;
		int phase; // 1: after the flight model has run this frame
		FlightLoopCall callback;
		void *refcon;
	};

	struct CameraPosition
	{
		float x, y, z, pitch, heading, roll, zoom;
	};

	struct Api
	{
		DataRef (*FindDataRef)(const char *) = nullptr;
		int (*GetDatai)(DataRef) = nullptr;
		float (*GetDataf)(DataRef) = nullptr;
		double (*GetDatad)(DataRef) = nullptr;
		int (*GetDatavf)(DataRef, float *, int, int) = nullptr;
		FlightLoop (*CreateFlightLoop)(FlightLoopParams *) = nullptr;
		void (*DestroyFlightLoop)(FlightLoop) = nullptr;
		void (*ScheduleFlightLoop)(FlightLoop, float, int) = nullptr;
		int (*GetCycleNumber)() = nullptr;
		void (*ReadCameraPosition)(CameraPosition *) = nullptr;
		void (*DebugString)(const char *) = nullptr;
		int (*RegisterDrawCallback)(DrawCall, int, int, void *) = nullptr;
		int (*UnregisterDrawCallback)(DrawCall, int, int, void *) = nullptr;
	} api;

	HANDLE mapping = nullptr;
	Share *share = nullptr;
	FlightLoop loop = nullptr;
	DataRef world = nullptr, projection = nullptr, fov = nullptr, viewType = nullptr, reverseZ = nullptr, paused = nullptr, width = nullptr, height = nullptr;
	DataRef external = nullptr, aircraft[3] = {}, attitude[3] = {}, head[3] = {}, headAngles[3] = {}, span = nullptr, length = nullptr, aboveGround = nullptr;

	void find_all(DataRef (&out)[3], const char *a, const char *b, const char *c)
	{
		out[0] = api.FindDataRef(a);
		out[1] = api.FindDataRef(b);
		out[2] = api.FindDataRef(c);
	}
	void read_all(DataRef (&refs)[3], float (&out)[3])
	{
		for (int i = 0; i < 3; ++i)
			out[i] = refs[i] ? api.GetDataf(refs[i]) : 0.0f;
	}

	template <typename T> bool find(HMODULE module, const char *name, T &out)
	{
		out = reinterpret_cast<T>(GetProcAddress(module, name));
		return out != nullptr;
	}

	bool load_api()
	{
		const HMODULE xplm = GetModuleHandleW(L"XPLM_64.dll");
		if (xplm && find(xplm, "XPLMRegisterDrawCallback", api.RegisterDrawCallback))
			find(xplm, "XPLMUnregisterDrawCallback", api.UnregisterDrawCallback);
		return xplm && find(xplm, "XPLMFindDataRef", api.FindDataRef) && find(xplm, "XPLMGetDatai", api.GetDatai) && find(xplm, "XPLMGetDataf", api.GetDataf) && find(xplm, "XPLMGetDatad", api.GetDatad)
			&& find(xplm, "XPLMGetDatavf", api.GetDatavf) && find(xplm, "XPLMCreateFlightLoop", api.CreateFlightLoop) && find(xplm, "XPLMDestroyFlightLoop", api.DestroyFlightLoop)
			&& find(xplm, "XPLMScheduleFlightLoop", api.ScheduleFlightLoop) && find(xplm, "XPLMGetCycleNumber", api.GetCycleNumber)
			&& find(xplm, "XPLMReadCameraPosition", api.ReadCameraPosition) && find(xplm, "XPLMDebugString", api.DebugString);
	}

	void say(const char *text)
	{
		if (api.DebugString)
			api.DebugString(text);
	}

	void take(int which)
	{
		if (!share)
			return;
		const uint32_t next = share->sequence[which] + 1;
		Camera &c = share->camera[which][next % ENTRIES];
		c.sequence = 0;
		MemoryBarrier();
		LARGE_INTEGER now = {};
		QueryPerformanceCounter(&now);
		c.time = now.QuadPart;
		c.cycle = api.GetCycleNumber();
		api.GetDatavf(world, c.world, 0, 16);
		api.GetDatavf(projection, c.projection, 0, 16);
		CameraPosition p = {};
		api.ReadCameraPosition(&p);
		c.position[0] = p.x; c.position[1] = p.y; c.position[2] = p.z;
		c.angles[0] = p.pitch; c.angles[1] = p.heading; c.angles[2] = p.roll;
		c.fov = fov ? api.GetDataf(fov) : 0.0f;
		c.viewType = viewType ? api.GetDatai(viewType) : 0;
		c.reverseZ = reverseZ ? api.GetDatai(reverseZ) : 0;
		c.paused = paused ? api.GetDatai(paused) : 0;
		c.width = width ? api.GetDatai(width) : 0;
		c.height = height ? api.GetDatai(height) : 0;
		c.external = external ? api.GetDatai(external) : 0;
		for (int i = 0; i < 3; ++i)
			c.aircraft[i] = aircraft[i] ? api.GetDatad(aircraft[i]) : 0.0;
		read_all(attitude, c.attitude);
		read_all(head, c.head);
		read_all(headAngles, c.headAngles);
		c.span = span ? api.GetDataf(span) : 0.0f;
		c.length = length ? api.GetDataf(length) : 0.0f;
		c.aboveGround = aboveGround ? api.GetDataf(aboveGround) : 0.0f;
		MemoryBarrier();
		c.sequence = next;
		share->sequence[which] = next;
	}

	// As X-Plane draws the frame. Nothing is drawn here.
	bool drawing = false;
	int drawnCycle = -1;
	int drawn(int, int, void *)
	{
		const int cycle = share ? api.GetCycleNumber() : drawnCycle;
		if (cycle != drawnCycle)
		{
			drawnCycle = cycle;
			take(1);
		}
		return 1;
	}

	// Only while Fusion Engine wants it.
	void follow_drawing(bool on)
	{
		if (on == drawing || !api.RegisterDrawCallback || !api.UnregisterDrawCallback)
			return;
		drawing = on;
		if (on)
			api.RegisterDrawCallback(drawn, WINDOWS, 1, nullptr);
		else
			api.UnregisterDrawCallback(drawn, WINDOWS, 1, nullptr);
	}

	// Once a frame.
	float tick(float, float, int, void *)
	{
		if (!share)
			return 0.0f;
		share->mainThread = GetCurrentThreadId();
		take(0);
		follow_drawing(share->wanted != 0 && GetTickCount() - share->wanted < 3000);
		return -1.0f; // again next frame
	}

	void close_share()
	{
		if (share)
			UnmapViewOfFile(share);
		if (mapping)
			CloseHandle(mapping);
		share = nullptr;
		mapping = nullptr;
	}
}

extern "C" __declspec(dllexport) int XPluginStart(char *name, char *signature, char *description)
{
	// X-Plane's buffers hold 256 characters each.
	strcpy_s(name, 256, "OptiShade X-Plane");
	strcpy_s(signature, 256, "optishade.xplane.camera");
	strcpy_s(description, 256, "Tells OptiShade where the camera is (experimental). It only reads.");
	if (!load_api())
		return 0;
	world = api.FindDataRef("sim/graphics/view/world_matrix");
	projection = api.FindDataRef("sim/graphics/view/projection_matrix_3d");
	fov = api.FindDataRef("sim/graphics/view/field_of_view_deg");
	viewType = api.FindDataRef("sim/graphics/view/view_type");
	reverseZ = api.FindDataRef("sim/graphics/view/is_reverse_float_z");
	paused = api.FindDataRef("sim/time/paused");
	width = api.FindDataRef("sim/graphics/view/window_width");
	height = api.FindDataRef("sim/graphics/view/window_height");
	external = api.FindDataRef("sim/graphics/view/view_is_external");
	find_all(aircraft, "sim/flightmodel/position/local_x", "sim/flightmodel/position/local_y", "sim/flightmodel/position/local_z");
	find_all(attitude, "sim/flightmodel/position/theta", "sim/flightmodel/position/psi", "sim/flightmodel/position/phi");
	find_all(head, "sim/graphics/view/pilots_head_x", "sim/graphics/view/pilots_head_y", "sim/graphics/view/pilots_head_z");
	find_all(headAngles, "sim/graphics/view/pilots_head_the", "sim/graphics/view/pilots_head_psi", "sim/graphics/view/pilots_head_phi");
	span = api.FindDataRef("sim/aircraft/view/acf_size_x");
	length = api.FindDataRef("sim/aircraft/view/acf_size_z");
	aboveGround = api.FindDataRef("sim/flightmodel/position/y_agl");
	if (!world || !projection)
	{
		say("[OptiShade X-Plane] This X-Plane doesn't give the camera, so nothing is shared.\n");
		return 0;
	}
	wchar_t shareName[64] = {};
	swprintf_s(shareName, NAME_FORMAT, GetCurrentProcessId());
	mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(Share), shareName);
	share = mapping ? static_cast<Share *>(MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(Share))) : nullptr;
	if (!share)
	{
		close_share();
		return 0;
	}
	std::memset(share, 0, sizeof(Share));
	share->version = VERSION;
	share->entrySize = sizeof(Camera);
	share->entries = ENTRIES;
	share->mainThread = GetCurrentThreadId();
	MemoryBarrier();
	share->magic = MAGIC;
	FlightLoopParams params = { sizeof(FlightLoopParams), 1, tick, nullptr };
	loop = api.CreateFlightLoop(&params);
	return 1;
}

extern "C" __declspec(dllexport) void XPluginStop()
{
	follow_drawing(false);
	if (loop)
		api.DestroyFlightLoop(loop);
	loop = nullptr;
	close_share();
}

extern "C" __declspec(dllexport) int XPluginEnable()
{
	if (loop)
		api.ScheduleFlightLoop(loop, -1.0f, 1);
	say("[OptiShade X-Plane] Camera shared with OptiShade (experimental).\n");
	return 1;
}

extern "C" __declspec(dllexport) void XPluginDisable()
{
	follow_drawing(false);
	if (loop)
		api.ScheduleFlightLoop(loop, 0.0f, 1);
}

extern "C" __declspec(dllexport) void XPluginReceiveMessage(int, int, void *) {}
