// Developer-only: a DirectX 12 window that upscales its picture with DLSS the way a game does, or smooths it with its own
// TAA, and changes between the two while it runs. Fusion Engine sits beside it as dxgi.dll. Never shipped.
//
//   OptiShadeFusionTest12Dlss.exe <frames> -
// The same variables as the DirectX 11 window (fusion_test_window_dx11_dlss.cpp): OPTISHADE_TEST_SIZE, _PAN, _LOAD, _FPS,
// _SECONDS, _TAA, _SWITCH, _KEEP, _SHUT, _TEARING. The scene is made by a shader; no picture file.
// OPTISHADE_TEST_SL=<multiplier>: frame generation of its own (DLSS-G), as a game has it: NVIDIA's Streamline files are in
// the streamline folder beside it. OPTISHADE_TEST_SL_AT=<seconds>:<multiplier, 1 is off>,...: changed there.
// Built as OptiShadeFusionTest12Sl22 against NVIDIA's Streamline 2.2.1 (as Microsoft Flight Simulator 2020 has it): its
// calls are that version's (slSetTag, Reflex markers, no PCL), with that version's files in the streamline folder.
// Every few seconds it says how many pictures the swap chain showed for each of the game's frames (DXGI's own count).
// OPTISHADE_TEST_SL_PLAIN_DEVICE=1: the device from d3d12.dll itself, the factory from Streamline (Microsoft Flight Simulator 2020).
// OPTISHADE_TEST_BARE_QUEUE=1: the swap chain made with the queue under the effects runtime's wrapper.
// OPTISHADE_TEST_REAL_NGX=1: DLSS opened with the device under the effects runtime's wrapper while the window goes on
// recording on wrapped lists, as in Microsoft Flight Simulator 2020 with frame generation made by Fusion Engine.
// =2: the window also clears DLSS's output that way when DLSS starts (a handle from the real device's heap on the wrapped
// list), as DLSS does on some cards: Image Effects 1.0.148 crashed there.
// OPTISHADE_TEST_PARK=<ms>: that often the window goes on with a new command list and leaves the one before as it is,
// neither reset nor released, as a game's pool of lists does once a busy moment is over.
// OPTISHADE_TEST_RESIZE_EVERY=<ms>: ResizeBuffers that often. OPTISHADE_TEST_CHAIN_EVERY=<ms>: the swap chain is let go
// and made again that often, as games do around frame generation. OPTISHADE_TEST_POPOUT_EVERY=<ms>: the pop-out closes and
// opens again that often. All for what stays in memory afterwards.
// OPTISHADE_TEST_POPOUT_AT=<seconds>: a second window opens then (1204x1204, as a flight sim's instrument pop-out), with
// its own swap chain on the same queue, shown after every frame of the main one.
// OPTISHADE_TEST_DINPUT=1: DirectInput used as a camera add-on with controller support does it (ChasePlane): the mouse, the
// keyboard and every controller opened through one IDirectInput8W on a thread of its own, then each one read. =2: the
// controllers are opened first.
#include <Windows.h>
#include <d3d12.h>
#include <d3dcompiler.h>
#include <dbghelp.h>
#include <dxgi1_5.h>
#define DIRECTINPUT_VERSION 0x0800
#include <dinput.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cwchar>
#include <string>
#include <utility>
#include <vector>

#include <sl.h>
#include <sl_consts.h>
#include <sl_dlss_g.h>
#include <sl_reflex.h>
#ifdef OPTISHADE_SL22
namespace sl
{
using PCLMarker = ReflexMarker; // 2.2: the markers are Reflex's
}
#else
#include <sl_pcl.h>
#endif

#include <nvsdk_ngx.h>
#include <nvsdk_ngx_defs.h>
#include <nvsdk_ngx_params.h>

#pragma comment(lib, "dbghelp.lib")
#pragma comment(lib, "dxgi.lib")
#pragma comment(lib, "dinput8.lib")
#pragma comment(lib, "dxguid.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "d3dcompiler.lib")

namespace
{
	UINT WIDTH = 1920, HEIGHT = 1080;
	constexpr UINT BUFFERS = 3;

	LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam)
	{
		if (message == WM_SYSCOMMAND && (wparam & 0xfff0) == SC_KEYMENU)
			return 0;
		if (message == WM_DESTROY)
		{
			wchar_t name[32] = {};
			GetWindowTextW(window, name, 32);
			if (std::wcsstr(name, L"pop-out") != nullptr) // a pop-out closing isn't the game closing
				return 0;
			PostQuitMessage(0);
			return 0;
		}
		return DefWindowProcW(window, message, wparam, lparam);
	}

	LONG WINAPI save_dump(EXCEPTION_POINTERS *error)
	{
		HANDLE file = CreateFileW(L"crash.dmp", GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
		MINIDUMP_EXCEPTION_INFORMATION info = { GetCurrentThreadId(), error, FALSE };
		MiniDumpWriteDump(GetCurrentProcess(), GetCurrentProcessId(), file, static_cast<MINIDUMP_TYPE>(MiniDumpNormal | MiniDumpWithIndirectlyReferencedMemory), &info, nullptr, nullptr);
		CloseHandle(file);
		// Where: the module and offset of the fault, then return addresses found on the stack (no debugger needed).
		const auto where = [](const void *address, char *out, size_t size) {
			HMODULE module = nullptr;
			char name[MAX_PATH] = "?";
			if (GetModuleHandleExA(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, static_cast<const char *>(address), &module) && module)
			{
				GetModuleFileNameA(module, name, MAX_PATH);
				const char *base = std::strrchr(name, '\\');
				std::snprintf(out, size, "%s+0x%llx", base ? base + 1 : name, static_cast<unsigned long long>(static_cast<const char *>(address) - reinterpret_cast<const char *>(module)));
				return true;
			}
			return false;
		};
		char text[MAX_PATH + 32] = "";
		if (!where(error->ExceptionRecord->ExceptionAddress, text, sizeof(text)))
			std::snprintf(text, sizeof(text), "%p (no module)", error->ExceptionRecord->ExceptionAddress);
		std::printf("CRASH 0x%08lX at %s (thread %lu), info %llx %llx\n", error->ExceptionRecord->ExceptionCode, text, GetCurrentThreadId(),
			static_cast<unsigned long long>(error->ExceptionRecord->ExceptionInformation[0]), static_cast<unsigned long long>(error->ExceptionRecord->ExceptionInformation[1]));
		const auto *stack = reinterpret_cast<const ULONG_PTR *>(error->ContextRecord->Rsp);
		int found = 0;
		for (int i = 0; i < 2048 && found < 24; ++i)
		{
			MEMORY_BASIC_INFORMATION memory = {};
			if (!VirtualQuery(reinterpret_cast<const void *>(stack[i]), &memory, sizeof(memory)) || !(memory.Protect & (PAGE_EXECUTE_READ | PAGE_EXECUTE | PAGE_EXECUTE_READWRITE)))
				continue;
			if (where(reinterpret_cast<const void *>(stack[i]), text, sizeof(text)))
			{
				std::printf("  stack %s\n", text);
				++found;
			}
		}
		std::fflush(stdout);
		return EXCEPTION_EXECUTE_HANDLER;
	}

	// Where the test's DirectInput got to: 0 not started, 1 reading, 2 finished.
	volatile LONG dinputState = 0;

	DWORD WINAPI read_direct_input(void *window)
	{
		char order[8] = {};
		GetEnvironmentVariableA("OPTISHADE_TEST_DINPUT", order, sizeof(order));
		InterlockedExchange(&dinputState, 1);
		const HMODULE library = LoadLibraryW(L"dinput8.dll");
		using Create = HRESULT(WINAPI *)(HINSTANCE, DWORD, REFIID, void **, IUnknown *);
		const auto create = reinterpret_cast<Create>(library ? GetProcAddress(library, "DirectInput8Create") : nullptr);
		IDirectInput8W *input = nullptr;
		if (!create || FAILED(create(GetModuleHandleW(nullptr), DIRECTINPUT_VERSION, IID_IDirectInput8W, reinterpret_cast<void **>(&input), nullptr)))
		{
			std::printf("DirectInput: not started\n");
			return 1;
		}
		std::vector<GUID> guids = { GUID_SysMouse, GUID_SysKeyboard };
		input->EnumDevices(DI8DEVCLASS_GAMECTRL, [](const DIDEVICEINSTANCEW *one, void *list) -> BOOL {
			static_cast<std::vector<GUID> *>(list)->push_back(one->guidInstance);
			return DIENUM_CONTINUE;
		}, &guids, DIEDFL_ATTACHEDONLY);
		if (order[0] == '2')
			std::rotate(guids.begin(), guids.begin() + 2, guids.end());
		struct Opened { IDirectInputDevice8W *device; DWORD bytes; };
		std::vector<Opened> devices;
		unsigned controllers = 0;
		for (const GUID &guid : guids)
		{
			IDirectInputDevice8W *device = nullptr;
			if (FAILED(input->CreateDevice(guid, &device, nullptr)) || !device)
				continue;
			device->SetDataFormat(guid == GUID_SysMouse ? &c_dfDIMouse2 : guid == GUID_SysKeyboard ? &c_dfDIKeyboard : &c_dfDIJoystick2);
			DIPROPDWORD size = { { sizeof(DIPROPDWORD), sizeof(DIPROPHEADER), 0, DIPH_DEVICE }, 32 };
			device->SetProperty(DIPROP_BUFFERSIZE, &size.diph);
			device->SetCooperativeLevel(static_cast<HWND>(window), DISCL_BACKGROUND | DISCL_NONEXCLUSIVE);
			device->Acquire();
			const bool mouse = guid == GUID_SysMouse, keyboard = guid == GUID_SysKeyboard;
			controllers += !mouse && !keyboard;
			devices.push_back({ device, static_cast<DWORD>(mouse ? sizeof(DIMOUSESTATE2) : keyboard ? 256 : sizeof(DIJOYSTATE2)) });
		}
		std::printf("DirectInput: %zu of %zu devices opened, %u of them controllers\n", devices.size(), guids.size(), controllers);
		std::fflush(stdout);
		unsigned states = 0, events = 0, tries = 0;
		for (int round = 0; round < 100; ++round, Sleep(10))
			for (const auto &[device, bytes] : devices)
			{
				BYTE state[sizeof(DIJOYSTATE2)] = {};
				DIDEVICEOBJECTDATA data[8] = {};
				DWORD count = 8;
				++tries;
				device->Poll();
				states += SUCCEEDED(device->GetDeviceState(bytes, state));
				events += SUCCEEDED(device->GetDeviceData(sizeof(DIDEVICEOBJECTDATA), data, &count, 0));
			}
		unsigned kept = 0;
		for (const auto &[device, bytes] : devices)
		{
			device->Unacquire();
			kept += device->Release() != 0;
		}
		input->Release();
		std::printf("DirectInput: of %u reads, %u states and %u event lists came back; %u devices not let go\n", tries, states, events, kept);
		std::fflush(stdout);
		InterlockedExchange(&dinputState, 2);
		return 0;
	}

	bool ok(HRESULT hr, const char *what)
	{
		if (FAILED(hr))
			std::fprintf(stderr, "%s failed (0x%08lx)\n", what, static_cast<unsigned long>(hr));
		return SUCCEEDED(hr);
	}

	template <typename T> T find(HMODULE module, const char *name)
	{
		const auto result = reinterpret_cast<T>(GetProcAddress(module, name));
		if (result == nullptr)
			std::fprintf(stderr, "%s isn't there\n", name);
		return result;
	}

	float number(const char *name, float otherwise)
	{
		char text[32] = {};
		return GetEnvironmentVariableA(name, text, sizeof(text)) ? static_cast<float>(std::atof(text)) : otherwise;
	}

	// Streamline, called as a game that finds it at run time does
	struct Streamline
	{
		HMODULE module = nullptr;
		PFN_D3D12_CREATE_DEVICE createDevice = nullptr;
		HRESULT(WINAPI *createFactory)(UINT, REFIID, void **) = nullptr;
		decltype(&slGetNewFrameToken) newFrame = nullptr;
		decltype(&slSetConstants) constants = nullptr;
#ifdef OPTISHADE_SL22
		decltype(&slSetTag) tagNow = nullptr;
		PFun_slReflexSetMarker *marker = nullptr;
		sl::Result tag(const sl::FrameToken &, const sl::ViewportHandle &at, const sl::ResourceTag *tags, uint32_t count, ID3D12GraphicsCommandList *list) { return tagNow(at, tags, count, list); }
#else
		decltype(&slSetTagForFrame) tag = nullptr;
		PFun_slPCLSetMarker *marker = nullptr;
#endif
		PFun_slDLSSGSetOptions *options = nullptr;
		PFun_slDLSSGGetState *state = nullptr;
		PFun_slReflexSleep *sleep = nullptr;
		sl::ViewportHandle viewport { 0 };
		bool start()
		{
			wchar_t path[MAX_PATH] = {};
			GetModuleFileNameW(nullptr, path, MAX_PATH);
			*wcsrchr(path, L'\\') = 0;
			// OPTISHADE_TEST_SL_HERE=1: the game's own Streamline beside it, as Microsoft Flight Simulator 2020 keeps it (the
			// streamline folder is then Fusion Engine's own).
			const std::wstring folder = std::wstring(path) + (GetEnvironmentVariableW(L"OPTISHADE_TEST_SL_HERE", nullptr, 0) ? L"" : L"\\streamline");
			module = LoadLibraryW((folder + L"\\sl.interposer.dll").c_str());
			if (module == nullptr)
				return false;
			const wchar_t *places[] = { folder.c_str() };
#ifdef OPTISHADE_SL22
			const sl::Feature features[] = { sl::kFeatureDLSS_G, sl::kFeatureReflex };
#else
			const sl::Feature features[] = { sl::kFeatureDLSS_G, sl::kFeatureReflex, sl::kFeaturePCL };
#endif
			sl::Preferences preferences {};
			preferences.pathsToPlugins = places;
			preferences.numPathsToPlugins = 1;
			preferences.featuresToLoad = features;
			preferences.numFeaturesToLoad = static_cast<uint32_t>(std::size(features));
			preferences.applicationId = 231313132;
			preferences.renderAPI = sl::RenderAPI::eD3D12;
			preferences.logLevel = sl::LogLevel::eDefault;
			preferences.logMessageCallback = [](sl::LogType type, const char *text) { if (type != sl::LogType::eInfo) std::printf("sl: %s", text); };
#ifdef OPTISHADE_SL22
			preferences.flags = sl::PreferenceFlags::eDisableCLStateTracking;
#else
			preferences.flags = sl::PreferenceFlags::eDisableCLStateTracking | sl::PreferenceFlags::eUseFrameBasedResourceTagging;
#endif
			const auto init = find<decltype(&slInit)>(module, "slInit");
			const auto result = init(preferences, sl::kSDKVersion);
			std::printf("slInit %d\n", static_cast<int>(result));
			createDevice = find<PFN_D3D12_CREATE_DEVICE>(module, "D3D12CreateDevice");
			createFactory = reinterpret_cast<decltype(createFactory)>(GetProcAddress(module, "CreateDXGIFactory2"));
			newFrame = find<decltype(newFrame)>(module, "slGetNewFrameToken");
			constants = find<decltype(constants)>(module, "slSetConstants");
#ifdef OPTISHADE_SL22
			tagNow = find<decltype(tagNow)>(module, "slSetTag");
#else
			tag = find<decltype(tag)>(module, "slSetTagForFrame");
#endif
			return result == sl::Result::eOk && createDevice && createFactory;
		}
		void functions(ID3D12Device *device)
		{
			std::printf("slSetD3DDevice %d\n", static_cast<int>(find<decltype(&slSetD3DDevice)>(module, "slSetD3DDevice")(device)));
			const auto get = find<decltype(&slGetFeatureFunction)>(module, "slGetFeatureFunction");
			const auto take = [&](sl::Feature feature, const char *name, auto &to) {
				void *found = nullptr;
				const auto result = get(feature, name, found);
				to = reinterpret_cast<std::remove_reference_t<decltype(to)>>(found);
				if (result != sl::Result::eOk)
					std::printf("%s %d\n", name, static_cast<int>(result));
			};
			take(sl::kFeatureDLSS_G, "slDLSSGSetOptions", options);
			take(sl::kFeatureDLSS_G, "slDLSSGGetState", state);
			take(sl::kFeatureReflex, "slReflexSleep", sleep);
#ifdef OPTISHADE_SL22
			take(sl::kFeatureReflex, "slReflexSetMarker", marker);
#else
			take(sl::kFeaturePCL, "slPCLSetMarker", marker);
#endif
			PFun_slReflexSetOptions *reflex = nullptr;
			take(sl::kFeatureReflex, "slReflexSetOptions", reflex);
			sl::ReflexOptions low {};
			low.mode = sl::ReflexMode::eLowLatency;
			if (reflex)
				std::printf("slReflexSetOptions %d\n", static_cast<int>(reflex(low)));
		}
		void multiplier(unsigned int wanted)
		{
			sl::DLSSGOptions choice {};
			choice.mode = wanted > 1 ? sl::DLSSGMode::eOn : sl::DLSSGMode::eOff;
			choice.numFramesToGenerate = wanted > 1 ? wanted - 1 : 1;
			if (options)
				std::printf("slDLSSGSetOptions %ux %d\n", wanted, static_cast<int>(options(viewport, choice)));
			std::fflush(stdout);
		}
	};

	const char *const SCENE = R"(
cbuffer Scene : register(b0) { float2 size; float pan; float frame; float load; float taa; };
Texture2D now : register(t0);
Texture2D before : register(t1);
Texture2D moved : register(t2);
SamplerState clamped : register(s0);
float4 vs(uint id : SV_VertexID) : SV_Position { return float4(id == 1 ? 3.0 : -1.0, id == 2 ? -3.0 : 1.0, 0, 1); }
float hash(float2 p) { return frac(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
float noise(float2 p) { float2 i = floor(p), f = frac(p); f = f * f * (3 - 2 * f); return lerp(lerp(hash(i), hash(i + float2(1, 0)), f.x), lerp(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y); }
float3 ground(float2 p) { float n = 0, a = 0.5; [unroll] for (int i = 0; i < 6; ++i) { n += noise(p) * a; p *= 2.03; a *= 0.5; } return lerp(float3(0.16, 0.2, 0.09), float3(0.62, 0.52, 0.36), n); }
struct Out { float4 color : SV_Target0; float2 motion : SV_Target1; float depth : SV_Depth; };
Out ps(float4 p : SV_Position)
{
	Out o;
	float2 at = p.xy + float2(pan * frame, 0);
	float speed = pan;
	o.depth = 0.01;
	float3 c = p.y < size.y * 0.35 ? lerp(float3(0.25, 0.45, 0.8), float3(0.75, 0.82, 0.9), p.y / size.y * 2.5) : ground(at * 0.02);
	const float spacing = size.x * 0.17;
	const float cell = floor(at.x / spacing);
	const float left = (cell + 0.2) * spacing, top = size.y * (0.18 + 0.2 * hash(cell.xx));
	if (at.x > left && at.x < left + spacing * 0.5 && p.y > top && p.y < size.y * 0.62)
	{
		const float2 w = frac((at - float2(left, top)) / 26.0);
		c = all(abs(w - 0.5) < 0.28) ? float3(0.1, 0.14, 0.2) : lerp(float3(0.55, 0.5, 0.46), float3(0.7, 0.36, 0.28), hash(cell.xx + 3));
		o.depth = 0.05;
	}
	float extra = 0;
	for (float i = 1; i < load; ++i)
		extra += noise(at * 0.01 + i);
	o.color = float4(c + extra * 1e-7, 1);
	o.motion = float2(speed, 0);
	return o;
}
float4 smoothed(float4 p : SV_Position) : SV_Target
{
	const int2 q = int2(p.xy);
	float3 c = now.Load(int3(q, 0)).rgb, low = c, high = c;
	[unroll] for (int y = -1; y <= 1; ++y)
		[unroll] for (int x = -1; x <= 1; ++x)
		{
			const float3 n = now.Load(int3(clamp(q + int2(x, y), int2(0, 0), int2(size) - 1), 0)).rgb;
			low = min(low, n);
			high = max(high, n);
		}
	const float2 from = (p.xy + moved.Load(int3(q, 0)).xy) / size;
	const bool inside = all(from > 0) && all(from < 1) && frame > 0.5;
	return float4(inside ? lerp(clamp(before.SampleLevel(clamped, from, 0).rgb, low, high), c, 0.1) : c, 1);
}
)";
}

int main(int argc, char **argv)
{
	SetUnhandledExceptionFilter(save_dump);
	const int frameLimit = argc > 1 ? std::atoi(argv[1]) : 600;
	char text[128] = {};
	unsigned int w = 0, h = 0;
	if (GetEnvironmentVariableA("OPTISHADE_TEST_SIZE", text, sizeof(text)) && sscanf_s(text, "%ux%u", &w, &h) == 2)
	{
		WIDTH = w;
		HEIGHT = h;
	}
	const float pan = number("OPTISHADE_TEST_PAN", 4), load = number("OPTISHADE_TEST_LOAD", 1);
	const int cap = static_cast<int>(number("OPTISHADE_TEST_FPS", 0)), most = static_cast<int>(number("OPTISHADE_TEST_SECONDS", 0));
	bool taa = number("OPTISHADE_TEST_TAA", 0) > 0;
	const bool keepFeature = number("OPTISHADE_TEST_KEEP", 0) > 0, shutNgx = number("OPTISHADE_TEST_SHUT", 0) > 0;
	std::vector<std::pair<int, bool>> plan;
	char switches[128] = {};
	GetEnvironmentVariableA("OPTISHADE_TEST_SWITCH", switches, sizeof(switches));
	for (const char *at = switches; at != nullptr && *at; at = strchr(at, ','), at = at ? at + 1 : nullptr)
		if (const char *colon = strchr(at, ':'))
			plan.emplace_back(std::atoi(at), strncmp(colon + 1, "taa", 3) == 0);

	WNDCLASSW wc = {};
	wc.lpfnWndProc = window_proc;
	wc.hInstance = GetModuleHandleW(nullptr);
	wc.lpszClassName = L"OptiShadeFusionTest12Dlss";
	RegisterClassW(&wc);
	RECT rect = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
	AdjustWindowRect(&rect, WS_OVERLAPPEDWINDOW, FALSE);
	HWND window = CreateWindowW(wc.lpszClassName, L"OptiShade Fusion Engine test (DirectX 12, DLSS)", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
		CW_USEDEFAULT, CW_USEDEFAULT, rect.right - rect.left, rect.bottom - rect.top, nullptr, nullptr, wc.hInstance, nullptr);

	// Frame generation only runs in front: a menu key lets Windows bring this window there
	if (number("OPTISHADE_TEST_SL", 0) > 0)
	{
		INPUT keys[2] = {};
		keys[0].type = keys[1].type = INPUT_KEYBOARD;
		keys[0].ki.wVk = keys[1].ki.wVk = VK_MENU;
		keys[1].ki.dwFlags = KEYEVENTF_KEYUP;
		SendInput(2, keys, sizeof(INPUT));
	}
	if (number("OPTISHADE_TEST_SL", 0) > 0)
	{
		SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE);
		const DWORD front = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
		AttachThreadInput(GetCurrentThreadId(), front, TRUE);
		SetForegroundWindow(window);
		AttachThreadInput(GetCurrentThreadId(), front, FALSE);
	}
	Streamline streamline;
	const unsigned int slWanted = static_cast<unsigned int>(number("OPTISHADE_TEST_SL", 0));
	if (slWanted > 0 && !streamline.start())
		return 3;
	std::vector<std::pair<int, unsigned int>> slPlan;
	char slText[128] = {};
	GetEnvironmentVariableA("OPTISHADE_TEST_SL_AT", slText, sizeof(slText));
	for (const char *at = slText; at != nullptr && *at; at = strchr(at, ','), at = at ? at + 1 : nullptr)
		if (const char *colon = strchr(at, ':'))
			slPlan.emplace_back(std::atoi(at), std::atoi(colon + 1));
	IDXGIFactory4 *factory = nullptr;
	if (!ok(slWanted > 0 ? streamline.createFactory(0, IID_PPV_ARGS(&factory)) : CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)), "CreateDXGIFactory2"))
		return 2;
	IDXGIAdapter1 *adapter = nullptr;
	for (UINT i = 0; factory->EnumAdapters1(i, &adapter) == S_OK; ++i)
	{
		DXGI_ADAPTER_DESC1 desc = {};
		adapter->GetDesc1(&desc);
		if (desc.VendorId == 0x10DE)
			break;
		adapter->Release();
		adapter = nullptr;
	}
	const HMODULE d3d12 = LoadLibraryW(L"d3d12.dll");
	// OPTISHADE_TEST_SL_PLAIN_DEVICE=1: the device (and so its queue) from d3d12.dll itself while the factory is
	// Streamline's, as Microsoft Flight Simulator 2020 does: Streamline then gets a queue that isn't its own.
	const bool plainDevice = number("OPTISHADE_TEST_SL_PLAIN_DEVICE", 0) > 0;
	const auto createDevice = slWanted > 0 && !plainDevice ? streamline.createDevice : reinterpret_cast<PFN_D3D12_CREATE_DEVICE>(GetProcAddress(d3d12, "D3D12CreateDevice"));
	const auto serialize = reinterpret_cast<PFN_D3D12_SERIALIZE_ROOT_SIGNATURE>(GetProcAddress(d3d12, "D3D12SerializeRootSignature"));
	ID3D12Device *device = nullptr;
	if (!ok(createDevice(adapter, D3D_FEATURE_LEVEL_12_0, IID_PPV_ARGS(&device)), "D3D12CreateDevice"))
		return 2;
	if (slWanted > 0)
		streamline.functions(device);
	ID3D12CommandQueue *queue = nullptr;
	D3D12_COMMAND_QUEUE_DESC queueDesc = {};
	device->CreateCommandQueue(&queueDesc, IID_PPV_ARGS(&queue));
	const bool tearing = number("OPTISHADE_TEST_TEARING", 0) > 0;
	DXGI_SWAP_CHAIN_DESC1 sd = {};
	sd.Width = WIDTH;
	sd.Height = HEIGHT;
	sd.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
	sd.SampleDesc.Count = 1;
	sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
	sd.BufferCount = BUFFERS;
	sd.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
	sd.Flags = tearing ? DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0;
	IDXGISwapChain1 *chain1 = nullptr;
	IDXGISwapChain3 *chain = nullptr;
	// OPTISHADE_TEST_BARE_QUEUE=1: the swap chain is made with the queue under the effects runtime's wrapper, as a layer
	// in between can hand it on (frame generation made by Fusion Engine in Microsoft Flight Simulator 2020). The window
	// still draws on its own queue.
	IUnknown *swapQueue = queue;
	if (number("OPTISHADE_TEST_BARE_QUEUE", 0) > 0)
	{
		static const GUID unwrapped = { 0x7f2c9a11, 0x3b4e, 0x4d6a, { 0x81, 0x2f, 0x5e, 0x9c, 0xd3, 0x7a, 0x1b, 0x42 } };
		IUnknown *bare = nullptr;
		std::printf("bare queue: %s\n", SUCCEEDED(queue->QueryInterface(unwrapped, reinterpret_cast<void **>(&bare))) ? "found under the wrapper" : "no wrapper");
		if (bare != nullptr)
		{
			swapQueue = bare;
			bare->Release(); // the window's own queue keeps it alive
		}
	}
	if (!ok(factory->CreateSwapChainForHwnd(swapQueue, window, &sd, nullptr, nullptr, &chain1), "CreateSwapChainForHwnd") || !ok(chain1->QueryInterface(IID_PPV_ARGS(&chain)), "IDXGISwapChain3"))
		return 2;

	// Textures: colour, motion, what DLSS writes, TAA's two histories, depth
	const auto make = [&](DXGI_FORMAT format, D3D12_RESOURCE_FLAGS flags, D3D12_RESOURCE_STATES state, const float clearTo) {
		D3D12_HEAP_PROPERTIES heap = { D3D12_HEAP_TYPE_DEFAULT };
		D3D12_RESOURCE_DESC desc = {};
		desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
		desc.Width = WIDTH;
		desc.Height = HEIGHT;
		desc.DepthOrArraySize = desc.MipLevels = 1;
		desc.Format = format;
		desc.SampleDesc.Count = 1;
		desc.Flags = flags;
		D3D12_CLEAR_VALUE clear = { format == DXGI_FORMAT_R32_TYPELESS ? DXGI_FORMAT_D32_FLOAT : format };
		clear.DepthStencil.Depth = clearTo;
		ID3D12Resource *result = nullptr;
		ok(device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &desc, state, (flags & (D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET | D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL)) ? &clear : nullptr, IID_PPV_ARGS(&result)), "texture");
		return result;
	};
	constexpr auto READ = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE | D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
	ID3D12Resource *color = make(DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, READ, 0);
	ID3D12Resource *motion = make(DXGI_FORMAT_R16G16_FLOAT, D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, READ, 0);
	ID3D12Resource *output = make(DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_RESOURCE_STATE_UNORDERED_ACCESS, 0);
	ID3D12Resource *smooth[2] = { make(DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, READ, 0), make(DXGI_FORMAT_R8G8B8A8_UNORM, D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET, READ, 0) };
	ID3D12Resource *depth = make(DXGI_FORMAT_R32_TYPELESS, D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL, READ, 0);

	ID3D12DescriptorHeap *targets = nullptr, *depths = nullptr, *views = nullptr;
	const D3D12_DESCRIPTOR_HEAP_DESC targetDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_RTV, 4 }, depthDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_DSV, 1 }, viewDesc = { D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 6, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE };
	device->CreateDescriptorHeap(&targetDesc, IID_PPV_ARGS(&targets));
	device->CreateDescriptorHeap(&depthDesc, IID_PPV_ARGS(&depths));
	device->CreateDescriptorHeap(&viewDesc, IID_PPV_ARGS(&views));
	const auto target = [&](UINT i) { auto handle = targets->GetCPUDescriptorHandleForHeapStart(); handle.ptr += SIZE_T(i) * device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV); return handle; };
	ID3D12Resource *const drawn[4] = { color, motion, smooth[0], smooth[1] };
	for (UINT i = 0; i < 4; ++i)
		device->CreateRenderTargetView(drawn[i], nullptr, target(i));
	D3D12_DEPTH_STENCIL_VIEW_DESC dsv = { DXGI_FORMAT_D32_FLOAT, D3D12_DSV_DIMENSION_TEXTURE2D };
	device->CreateDepthStencilView(depth, &dsv, depths->GetCPUDescriptorHandleForHeapStart());
	const UINT viewStep = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
	for (UINT set = 0; set < 2; ++set)
	{
		ID3D12Resource *const read[3] = { color, smooth[set], motion };
		for (UINT i = 0; i < 3; ++i)
		{
			auto handle = views->GetCPUDescriptorHandleForHeapStart();
			handle.ptr += SIZE_T(set * 3 + i) * viewStep;
			device->CreateShaderResourceView(read[i], nullptr, handle);
		}
	}

	// Root: six constants, three textures, a sampler
	D3D12_DESCRIPTOR_RANGE range = { D3D12_DESCRIPTOR_RANGE_TYPE_SRV, 3, 0, 0, 0 };
	D3D12_ROOT_PARAMETER root[2] = {};
	root[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
	root[0].Constants.Num32BitValues = 6;
	root[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
	root[1].DescriptorTable = { 1, &range };
	D3D12_STATIC_SAMPLER_DESC sampler = {};
	sampler.Filter = D3D12_FILTER_MIN_MAG_MIP_LINEAR;
	sampler.AddressU = sampler.AddressV = sampler.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
	sampler.MaxLOD = D3D12_FLOAT32_MAX;
	const D3D12_ROOT_SIGNATURE_DESC signatureDesc = { 2, root, 1, &sampler, D3D12_ROOT_SIGNATURE_FLAG_NONE };
	ID3DBlob *blob = nullptr, *errors = nullptr, *vs = nullptr, *ps = nullptr, *smoothPs = nullptr;
	ID3D12RootSignature *signature = nullptr;
	if (!ok(serialize(&signatureDesc, D3D_ROOT_SIGNATURE_VERSION_1, &blob, &errors), "root signature") || !ok(device->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(), IID_PPV_ARGS(&signature)), "CreateRootSignature"))
		return 2;
	if (!ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "vs", "vs_5_0", 0, 0, &vs, &errors), "vs") || !ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "ps", "ps_5_0", 0, 0, &ps, &errors), "ps") ||
		!ok(D3DCompile(SCENE, strlen(SCENE), nullptr, nullptr, nullptr, "smoothed", "ps_5_0", 0, 0, &smoothPs, &errors), "smoothed"))
	{
		if (errors)
			std::fprintf(stderr, "%s\n", static_cast<const char *>(errors->GetBufferPointer()));
		return 2;
	}
	D3D12_GRAPHICS_PIPELINE_STATE_DESC pipelineDesc = {};
	pipelineDesc.pRootSignature = signature;
	pipelineDesc.VS = { vs->GetBufferPointer(), vs->GetBufferSize() };
	pipelineDesc.PS = { ps->GetBufferPointer(), ps->GetBufferSize() };
	for (auto &blend : pipelineDesc.BlendState.RenderTarget)
		blend.RenderTargetWriteMask = D3D12_COLOR_WRITE_ENABLE_ALL;
	pipelineDesc.SampleMask = UINT_MAX;
	pipelineDesc.RasterizerState.FillMode = D3D12_FILL_MODE_SOLID;
	pipelineDesc.RasterizerState.CullMode = D3D12_CULL_MODE_NONE;
	pipelineDesc.RasterizerState.DepthClipEnable = TRUE;
	pipelineDesc.DepthStencilState = { TRUE, D3D12_DEPTH_WRITE_MASK_ALL, D3D12_COMPARISON_FUNC_ALWAYS };
	pipelineDesc.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
	pipelineDesc.NumRenderTargets = 2;
	pipelineDesc.RTVFormats[0] = DXGI_FORMAT_R8G8B8A8_UNORM;
	pipelineDesc.RTVFormats[1] = DXGI_FORMAT_R16G16_FLOAT;
	pipelineDesc.DSVFormat = DXGI_FORMAT_D32_FLOAT;
	pipelineDesc.SampleDesc.Count = 1;
	ID3D12PipelineState *scene = nullptr, *smoothing = nullptr;
	if (!ok(device->CreateGraphicsPipelineState(&pipelineDesc, IID_PPV_ARGS(&scene)), "scene pipeline"))
		return 2;
	pipelineDesc.PS = { smoothPs->GetBufferPointer(), smoothPs->GetBufferSize() };
	pipelineDesc.DepthStencilState = {};
	pipelineDesc.NumRenderTargets = 1;
	pipelineDesc.RTVFormats[1] = DXGI_FORMAT_UNKNOWN;
	pipelineDesc.DSVFormat = DXGI_FORMAT_UNKNOWN;
	if (!ok(device->CreateGraphicsPipelineState(&pipelineDesc, IID_PPV_ARGS(&smoothing)), "TAA pipeline"))
		return 2;

	ID3D12CommandAllocator *allocators[BUFFERS] = {};
	for (auto &allocator : allocators)
		device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator));
	ID3D12GraphicsCommandList *list = nullptr;
	device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocators[0], nullptr, IID_PPV_ARGS(&list));
	list->Close();
	ID3D12Fence *fence = nullptr;
	device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence));
	HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);
	UINT64 fenceValue = 0, done[BUFFERS] = {};
	const auto idle = [&] {
		queue->Signal(fence, ++fenceValue);
		fence->SetEventOnCompletion(fenceValue, event);
		WaitForSingleObject(event, 3000);
	};

	// DLSS
	const bool withDlss = !taa || !plan.empty();
	wchar_t folder[MAX_PATH] = {};
	GetModuleFileNameW(nullptr, folder, MAX_PATH);
	*wcsrchr(folder, L'\\') = 0;
	const HMODULE ngx = withDlss ? LoadLibraryW(L"nvngx.dll") : GetModuleHandleW(nullptr);
	using Init = NVSDK_NGX_Result(NVSDK_CONV *)(unsigned long long, const wchar_t *, ID3D12Device *, NVSDK_NGX_Version, const NVSDK_NGX_FeatureCommonInfo *);
	using Parameters = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Parameter **);
	using Create = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D12GraphicsCommandList *, NVSDK_NGX_Feature, NVSDK_NGX_Parameter *, NVSDK_NGX_Handle **);
	using Evaluate = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D12GraphicsCommandList *, const NVSDK_NGX_Handle *, NVSDK_NGX_Parameter *, PFN_NVSDK_NGX_ProgressCallback);
	using Release = NVSDK_NGX_Result(NVSDK_CONV *)(NVSDK_NGX_Handle *);
	using CloseDevice = NVSDK_NGX_Result(NVSDK_CONV *)(ID3D12Device *);
	NVSDK_NGX_FeatureCommonInfo info = {};
	ID3D12Device *ngxDevice = device;
	if (number("OPTISHADE_TEST_REAL_NGX", 0) > 0)
	{
		static const GUID unwrapped = { 0x7f2c9a11, 0x3b4e, 0x4d6a, { 0x81, 0x2f, 0x5e, 0x9c, 0xd3, 0x7a, 0x1b, 0x42 } };
		ID3D12Device *bare = nullptr;
		std::printf("bare device: %s\n", SUCCEEDED(device->QueryInterface(unwrapped, reinterpret_cast<void **>(&bare))) ? "found under the wrapper" : "no wrapper");
		if (bare != nullptr)
		{
			ngxDevice = bare;
			bare->Release(); // the window's own device keeps it alive
		}
	}
	NVSDK_NGX_Parameter *parameters = nullptr;
	NVSDK_NGX_Handle *feature = nullptr;
	NVSDK_NGX_Handle *resetFor = nullptr;
	const auto openDlss = [&] {
		if (parameters == nullptr)
		{
			std::printf("NGX init %x\n", static_cast<unsigned>(find<Init>(ngx, "NVSDK_NGX_D3D12_Init_Ext")(231313132, folder, ngxDevice, NVSDK_NGX_Version_API, &info)));
			std::printf("NGX parameters %x\n", static_cast<unsigned>(find<Parameters>(ngx, "NVSDK_NGX_D3D12_GetCapabilityParameters")(&parameters)));
		}
		if (parameters == nullptr || feature != nullptr)
			return;
		parameters->Set(NVSDK_NGX_Parameter_CreationNodeMask, 1u);
		parameters->Set(NVSDK_NGX_Parameter_VisibilityNodeMask, 1u);
		parameters->Set(NVSDK_NGX_Parameter_Width, WIDTH);
		parameters->Set(NVSDK_NGX_Parameter_Height, HEIGHT);
		parameters->Set(NVSDK_NGX_Parameter_OutWidth, WIDTH);
		parameters->Set(NVSDK_NGX_Parameter_OutHeight, HEIGHT);
		parameters->Set(NVSDK_NGX_Parameter_PerfQualityValue, static_cast<int>(NVSDK_NGX_PerfQuality_Value_DLAA));
		parameters->Set(NVSDK_NGX_Parameter_DLSS_Feature_Create_Flags, static_cast<int>(NVSDK_NGX_DLSS_Feature_Flags_MVLowRes | NVSDK_NGX_DLSS_Feature_Flags_DepthInverted));
		idle();
		allocators[0]->Reset();
		list->Reset(allocators[0], nullptr);
		std::printf("DLSS create %x\n", static_cast<unsigned>(find<Create>(ngx, "NVSDK_NGX_D3D12_CreateFeature")(list, NVSDK_NGX_Feature_SuperSampling, parameters, &feature)));
		list->Close();
		ID3D12CommandList *lists[] = { list };
		queue->ExecuteCommandLists(1, lists);
		idle();
	};
	const auto letDlssGo = [&] {
		if (keepFeature)
			return;
		idle();
		if (feature != nullptr)
			std::printf("DLSS release %x\n", static_cast<unsigned>(find<Release>(ngx, "NVSDK_NGX_D3D12_ReleaseFeature")(feature)));
		feature = nullptr;
		if (shutNgx)
		{
			std::printf("NGX shutdown %x\n", static_cast<unsigned>(find<CloseDevice>(ngx, "NVSDK_NGX_D3D12_Shutdown1")(ngxDevice)));
			parameters = nullptr;
		}
	};
	if (withDlss && !taa)
		openDlss();
	const auto evaluate = withDlss ? find<Evaluate>(ngx, "NVSDK_NGX_D3D12_EvaluateFeature") : nullptr;

	if (slWanted > 0)
		streamline.multiplier(slWanted);
	size_t slNext = 0;
	int shownSince = 0;
	ULONGLONG shownAt = GetTickCount64();
	LARGE_INTEGER frequency, last;
	QueryPerformanceFrequency(&frequency);
	QueryPerformanceCounter(&last);
	const ULONGLONG began = GetTickCount64();
	size_t nextSwitch = 0;
	unsigned failed = 0;
	MSG msg = {};
	int frame = 0;
	for (; frame < frameLimit; ++frame)
	{
		while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE))
		{
			if (msg.message == WM_QUIT)
				frame = frameLimit;
			DispatchMessageW(&msg);
		}
		if (most > 0 && GetTickCount64() - began > most * 1000ull)
			break;
		static const bool readInput = number("OPTISHADE_TEST_DINPUT", 0) > 0;
		if (readInput && dinputState == 0 && GetTickCount64() - began > 3000)
		{
			dinputState = 1;
			if (HANDLE thread = CreateThread(nullptr, 0, read_direct_input, window, 0, nullptr))
				CloseHandle(thread);
		}
		if (nextSwitch < plan.size() && GetTickCount64() - began > plan[nextSwitch].first * 1000ull)
		{
			taa = plan[nextSwitch].second;
			std::printf("at %d s: %s\n", plan[nextSwitch++].first, taa ? "taa" : "dlss");
			std::fflush(stdout);
			if (taa)
				letDlssGo();
			else
				openDlss();
		}
		{
			static const ULONGLONG resizeEvery = static_cast<ULONGLONG>(number("OPTISHADE_TEST_RESIZE_EVERY", 0)), chainEvery = static_cast<ULONGLONG>(number("OPTISHADE_TEST_CHAIN_EVERY", 0));
			static ULONGLONG changedAt = GetTickCount64();
			static int changes = 0;
			const ULONGLONG every = resizeEvery > 0 ? resizeEvery : chainEvery;
			if (every > 0 && GetTickCount64() - changedAt >= every)
			{
				changedAt = GetTickCount64();
				idle();
				HRESULT result = S_OK;
				if (resizeEvery > 0)
					result = chain->ResizeBuffers(0, 0, 0, DXGI_FORMAT_UNKNOWN, sd.Flags);
				else
				{
					chain->Release();
					chain1->Release();
					chain = nullptr;
					chain1 = nullptr;
					result = factory->CreateSwapChainForHwnd(swapQueue, window, &sd, nullptr, nullptr, &chain1);
					if (SUCCEEDED(result))
						result = chain1->QueryInterface(IID_PPV_ARGS(&chain));
				}
				if (FAILED(result))
				{
					std::printf("swap chain change %d failed %lx\n", changes, static_cast<unsigned long>(result));
					return 6;
				}
				if (++changes % 5 == 0)
				{
					std::printf("swap chain changed %d times\n", changes);
					std::fflush(stdout);
				}
			}
		}
		sl::FrameToken *token = nullptr;
		if (slWanted > 0)
		{
			if (slNext < slPlan.size() && GetTickCount64() - began > slPlan[slNext].first * 1000ull)
				streamline.multiplier(slPlan[slNext++].second);
			streamline.newFrame(token, nullptr);
			streamline.sleep(*token);
			streamline.marker(sl::PCLMarker::eSimulationStart, *token);
			sl::Constants c {};
			const auto identity = [](sl::float4x4 &m) { for (uint32_t i = 0; i < 4; ++i) m.setRow(i, sl::float4(i == 0, i == 1, i == 2, i == 3)); };
			identity(c.cameraViewToClip);
			identity(c.clipToCameraView);
			identity(c.clipToLensClip);
			identity(c.clipToPrevClip);
			identity(c.prevClipToClip);
			c.jitterOffset = { 0, 0 };
			c.mvecScale = { 1.0f / WIDTH, 1.0f / HEIGHT };
			c.cameraPinholeOffset = { 0, 0 };
			c.cameraPos = { 0, 0, 0 };
			c.cameraUp = { 0, 1, 0 };
			c.cameraRight = { 1, 0, 0 };
			c.cameraFwd = { 0, 0, 1 };
			c.cameraNear = 0.1f;
			c.cameraFar = 1000.0f;
			c.cameraFOV = 1.0f;
			c.cameraAspectRatio = static_cast<float>(WIDTH) / HEIGHT;
			c.depthInverted = sl::Boolean::eTrue;
			c.cameraMotionIncluded = sl::Boolean::eTrue;
			c.motionVectors3D = sl::Boolean::eFalse;
			c.reset = frame == 0 ? sl::Boolean::eTrue : sl::Boolean::eFalse;
			streamline.constants(c, *token, streamline.viewport);
			streamline.marker(sl::PCLMarker::eSimulationEnd, *token);
			streamline.marker(sl::PCLMarker::eRenderSubmitStart, *token);
			if (GetTickCount64() - shownAt >= 5000)
			{
				sl::DLSSGState state {};
				streamline.state(streamline.viewport, state, nullptr);
#ifdef OPTISHADE_SL22
				const unsigned int mostMade = 0;
#else
				const unsigned int mostMade = state.numFramesToGenerateMax;
#endif
				// What the swap chain showed since the last time (DXGI's own count), for each of the game's frames.
				static UINT presentsBefore = 0;
				DXGI_FRAME_STATISTICS shownStats {};
				const bool counted = SUCCEEDED(chain->GetFrameStatistics(&shownStats));
				const double perFrame = counted && presentsBefore && frame > shownSince ? static_cast<double>(shownStats.PresentCount - presentsBefore) / (frame - shownSince) : 0.0;
				presentsBefore = counted ? shownStats.PresentCount : 0;
				std::printf("at %llu s: %.1f frames a second from the game, %u shown for each, status %u, most %u; the swap chain showed %.2f for each\n", (GetTickCount64() - began) / 1000, (frame - shownSince) * 1000.0 / (GetTickCount64() - shownAt), state.numFramesActuallyPresented, static_cast<unsigned int>(state.status), mostMade, perFrame);
				std::fflush(stdout);
				shownSince = frame;
				SetForegroundWindow(window);
				shownAt = GetTickCount64();
			}
		}
		const UINT index = chain->GetCurrentBackBufferIndex();
		if (fence->GetCompletedValue() < done[index])
		{
			fence->SetEventOnCompletion(done[index], event);
			WaitForSingleObject(event, 3000);
		}
		static const ULONGLONG park = static_cast<ULONGLONG>(number("OPTISHADE_TEST_PARK", 0));
		static ULONGLONG parkedAt = GetTickCount64();
		if (park > 0 && GetTickCount64() - parkedAt >= park)
		{
			parkedAt = GetTickCount64();
			for (auto &allocator : allocators) // the parked list keeps its own
				device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_DIRECT, IID_PPV_ARGS(&allocator));
			device->CreateCommandList(0, D3D12_COMMAND_LIST_TYPE_DIRECT, allocators[index], nullptr, IID_PPV_ARGS(&list));
			list->Close();
		}
		allocators[index]->Reset();
		list->Reset(allocators[index], nullptr);
		const auto change = [&](ID3D12Resource *resource, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to) {
			D3D12_RESOURCE_BARRIER barrier = {};
			barrier.Transition = { resource, D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES, from, to };
			list->ResourceBarrier(1, &barrier);
		};
		const float constants[6] = { static_cast<float>(WIDTH), static_cast<float>(HEIGHT), pan, static_cast<float>(frame), load, taa ? 1.0f : 0.0f };
		const D3D12_VIEWPORT view = { 0, 0, static_cast<float>(WIDTH), static_cast<float>(HEIGHT), 0, 1 };
		const D3D12_RECT all = { 0, 0, static_cast<LONG>(WIDTH), static_cast<LONG>(HEIGHT) };
		change(color, READ, D3D12_RESOURCE_STATE_RENDER_TARGET);
		change(motion, READ, D3D12_RESOURCE_STATE_RENDER_TARGET);
		change(depth, READ, D3D12_RESOURCE_STATE_DEPTH_WRITE);
		list->SetGraphicsRootSignature(signature);
		list->SetDescriptorHeaps(1, &views);
		list->SetGraphicsRoot32BitConstants(0, 6, constants, 0);
		list->SetGraphicsRootDescriptorTable(1, views->GetGPUDescriptorHandleForHeapStart());
		list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
		list->RSSetViewports(1, &view);
		const D3D12_CPU_DESCRIPTOR_HANDLE pair[2] = { target(0), target(1) };
		const auto depthTarget = depths->GetCPUDescriptorHandleForHeapStart();
		list->OMSetRenderTargets(2, pair, FALSE, &depthTarget);
		list->ClearDepthStencilView(depthTarget, D3D12_CLEAR_FLAG_DEPTH, 0, 0, 0, nullptr);
		list->SetPipelineState(scene);
		for (LONG y = 0; y < all.bottom; y += 40)
		{
			const D3D12_RECT strip = { 0, y, all.right, y + 40 };
			list->RSSetScissorRects(1, &strip);
			list->DrawInstanced(3, 1, 0, 0);
		}
		change(color, D3D12_RESOURCE_STATE_RENDER_TARGET, READ);
		change(motion, D3D12_RESOURCE_STATE_RENDER_TARGET, READ);
		change(depth, D3D12_RESOURCE_STATE_DEPTH_WRITE, READ);
		ID3D12Resource *shown = nullptr;
		D3D12_RESOURCE_STATES shownState = READ;
		if (taa)
		{
			const UINT to = (frame & 1) ^ 1;
			auto table = views->GetGPUDescriptorHandleForHeapStart();
			table.ptr += UINT64(frame & 1) * 3 * viewStep;
			change(smooth[to], READ, D3D12_RESOURCE_STATE_RENDER_TARGET);
			list->SetGraphicsRootDescriptorTable(1, table);
			const auto handle = target(2 + to);
			list->OMSetRenderTargets(1, &handle, FALSE, nullptr);
			list->RSSetScissorRects(1, &all);
			list->SetPipelineState(smoothing);
			list->DrawInstanced(3, 1, 0, 0);
			change(smooth[to], D3D12_RESOURCE_STATE_RENDER_TARGET, READ);
			shown = smooth[to];
		}
		else if (feature != nullptr)
		{
			parameters->Set(NVSDK_NGX_Parameter_Color, color);
			parameters->Set(NVSDK_NGX_Parameter_Output, output);
			// OPTISHADE_TEST_BAD_DLSS=1: DLSS is given the colour picture as its depth (not what it was opened for), as a
			// game whose DLSS fails every frame does (0xBAD00005), to see Fusion Engine's fallback.
			// 2: no depth at all, 3: no motion.
			const float bad = number("OPTISHADE_TEST_BAD_DLSS", 0);
			parameters->Set(NVSDK_NGX_Parameter_Depth, bad == 1 ? color : bad == 2 ? static_cast<ID3D12Resource *>(nullptr) : depth);
			parameters->Set(NVSDK_NGX_Parameter_MotionVectors, bad == 3 ? static_cast<ID3D12Resource *>(nullptr) : motion);
			parameters->Set(NVSDK_NGX_Parameter_Jitter_Offset_X, 0.f);
			parameters->Set(NVSDK_NGX_Parameter_Jitter_Offset_Y, 0.f);
			parameters->Set(NVSDK_NGX_Parameter_MV_Scale_X, 1.f);
			parameters->Set(NVSDK_NGX_Parameter_MV_Scale_Y, 1.f);
			parameters->Set(NVSDK_NGX_Parameter_Reset, feature != resetFor ? 1 : 0); // a new DLSS starts with no past, as games ask
			if (feature != resetFor && ngxDevice != device && number("OPTISHADE_TEST_REAL_NGX", 0) > 1)
			{
				static ID3D12DescriptorHeap *seen = nullptr, *hidden = nullptr;
				D3D12_DESCRIPTOR_HEAP_DESC heaps = { D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV, 1, D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE };
				ngxDevice->CreateDescriptorHeap(&heaps, IID_PPV_ARGS(&seen));
				heaps.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_NONE;
				ngxDevice->CreateDescriptorHeap(&heaps, IID_PPV_ARGS(&hidden));
				ngxDevice->CreateUnorderedAccessView(output, nullptr, nullptr, seen->GetCPUDescriptorHandleForHeapStart());
				ngxDevice->CreateUnorderedAccessView(output, nullptr, nullptr, hidden->GetCPUDescriptorHandleForHeapStart());
				std::printf("clearing with the real device's handle\n");
				std::fflush(stdout);
				ID3D12DescriptorHeap *const used[] = { seen };
				const FLOAT none[4] = {};
				list->SetDescriptorHeaps(1, used);
				list->ClearUnorderedAccessViewFloat(seen->GetGPUDescriptorHandleForHeapStart(), hidden->GetCPUDescriptorHandleForHeapStart(), output, none, 0, nullptr);
				std::printf("cleared\n");
			}
			resetFor = feature;
			parameters->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Width, WIDTH);
			parameters->Set(NVSDK_NGX_Parameter_DLSS_Render_Subrect_Dimensions_Height, HEIGHT);
			const auto result = evaluate(list, feature, parameters, nullptr);
			if (NVSDK_NGX_FAILED(result) && failed++ == 0)
				std::printf("DLSS evaluate %x at frame %d\n", static_cast<unsigned>(result), frame);
			shown = output;
			shownState = D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
		}
		if (token != nullptr)
		{
			sl::Resource depthOf { sl::ResourceType::eTex2d, depth, nullptr, nullptr, static_cast<uint32_t>(READ) };
			sl::Resource motionOf { sl::ResourceType::eTex2d, motion, nullptr, nullptr, static_cast<uint32_t>(READ) };
			sl::Resource plain { sl::ResourceType::eTex2d, shown ? shown : color, nullptr, nullptr, static_cast<uint32_t>(shown ? shownState : READ) };
			const sl::Extent whole { 0, 0, WIDTH, HEIGHT };
			const sl::ResourceTag tags[] = { { &depthOf, sl::kBufferTypeDepth, sl::ResourceLifecycle::eValidUntilPresent, &whole }, { &motionOf, sl::kBufferTypeMotionVectors, sl::ResourceLifecycle::eValidUntilPresent, &whole }, { &plain, sl::kBufferTypeHUDLessColor, sl::ResourceLifecycle::eOnlyValidNow, &whole } };
			const auto tagged = streamline.tag(*token, streamline.viewport, tags, 3, list);
			if (tagged != sl::Result::eOk && frame == 0)
				std::printf("slSetTagForFrame %d\n", static_cast<int>(tagged));
		}
		ID3D12Resource *back = nullptr;
		chain->GetBuffer(index, IID_PPV_ARGS(&back));
		if (shown != nullptr)
		{
			change(shown, shownState, D3D12_RESOURCE_STATE_COPY_SOURCE);
			change(back, D3D12_RESOURCE_STATE_PRESENT, D3D12_RESOURCE_STATE_COPY_DEST);
			list->CopyResource(back, shown);
			change(back, D3D12_RESOURCE_STATE_COPY_DEST, D3D12_RESOURCE_STATE_PRESENT);
			change(shown, D3D12_RESOURCE_STATE_COPY_SOURCE, shownState);
		}
		back->Release();
		list->Close();
		ID3D12CommandList *lists[] = { list };
		queue->ExecuteCommandLists(1, lists);
		for (LARGE_INTEGER t; cap > 0 && QueryPerformanceCounter(&t) && (t.QuadPart - last.QuadPart) * cap < frequency.QuadPart;)
			Sleep(0);
		QueryPerformanceCounter(&last);
		if (token != nullptr)
		{
			streamline.marker(sl::PCLMarker::eRenderSubmitEnd, *token);
			streamline.marker(sl::PCLMarker::ePresentStart, *token);
		}
		const HRESULT presented = chain->Present(0, tearing ? DXGI_PRESENT_ALLOW_TEARING : 0);
		if (FAILED(presented))
		{
			std::printf("Present %lx, device %lx at frame %d\n", static_cast<unsigned long>(presented), static_cast<unsigned long>(device->GetDeviceRemovedReason()), frame);
			return 5;
		}
		{
			static const int popoutAt = static_cast<int>(number("OPTISHADE_TEST_POPOUT_AT", 0));
			static IDXGISwapChain1 *popout = nullptr;
			static bool tried = false;
			static HWND popWindow = nullptr;
			static const ULONGLONG popEvery = static_cast<ULONGLONG>(number("OPTISHADE_TEST_POPOUT_EVERY", 0));
			static ULONGLONG popChanged = 0;
			if (popEvery > 0 && tried && GetTickCount64() - popChanged >= popEvery)
			{
				popChanged = GetTickCount64();
				if (popout != nullptr)
				{
					idle();
					popout->Release();
					popout = nullptr;
					DestroyWindow(popWindow);
				}
				else
					tried = false;
			}
			if (popoutAt > 0 && !tried && GetTickCount64() - began > popoutAt * 1000ull)
			{
				tried = true;
				popChanged = GetTickCount64();
				RECT box = { 0, 0, 1204, 1204 };
				AdjustWindowRect(&box, WS_OVERLAPPEDWINDOW, FALSE);
				popWindow = CreateWindowW(wc.lpszClassName, L"OptiShade test pop-out", WS_OVERLAPPEDWINDOW | WS_VISIBLE,
					60, 60, box.right - box.left, box.bottom - box.top, nullptr, nullptr, wc.hInstance, nullptr);
				DXGI_SWAP_CHAIN_DESC1 pd = sd;
				pd.Width = pd.Height = 1204;
				pd.BufferCount = 2;
				pd.Flags = 0;
				std::printf("pop-out at %d s: %s\n", popoutAt, popWindow && SUCCEEDED(factory->CreateSwapChainForHwnd(queue, popWindow, &pd, nullptr, nullptr, &popout)) ? "open" : "failed");
				std::fflush(stdout);
			}
			if (popout != nullptr)
			{
				static int shownPopout = 0;
				const HRESULT again = popout->Present(0, 0);
				if (++shownPopout % 300 == 1)
				{
					std::printf("pop-out shown %d (%lx)\n", shownPopout, static_cast<unsigned long>(again));
					std::fflush(stdout);
				}
			}
		}
		if (token != nullptr)
			streamline.marker(sl::PCLMarker::ePresentEnd, *token);
		queue->Signal(fence, ++fenceValue);
		done[index] = fenceValue;
	}
	idle();
	std::printf("%d frames, %u DLSS failures\n", frame, failed);
	return 0;
}
