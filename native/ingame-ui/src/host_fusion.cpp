// OptiShade's menu as drawn by Fusion Engine (OptiShade\OptiShadeMenu.dll).
//
// Fusion Engine's OptiShade patch (optishade_menu_host.cpp) loads this DLL and,
// each frame: calls OptiShadeMenu_Frame before its ImGui frame (shortcuts),
// then OptiShadeMenu_DrawOverlay (notices) and, while the menu is open,
// OptiShadeMenu_Draw instead of its own menu. Fusion Engine keeps its own input
// handling and rendering; this DLL shares its ImGui context and allocator.
#include "bridge_client.h"
#include "menu.h"
#include "perf_test.h"
#include "benchmark.h"
#include "headset_panels.h"
#include "monitor.h"
#include "splash.h"
#include "toast.h"
#include "widgets.h"
#include "i18n.h"

#include <imgui_internal.h>

#include <Windows.h>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <filesystem>

namespace optishade
{
	namespace
	{
		constexpr unsigned int MENU_ABI = 1;

		// Windows key code to the UI's key, for the keys shortcuts can use.
		ImGuiKey ui_key(int vk)
		{
			if (vk >= '0' && vk <= '9') return static_cast<ImGuiKey>(ImGuiKey_0 + (vk - '0'));
			if (vk >= 'A' && vk <= 'Z') return static_cast<ImGuiKey>(ImGuiKey_A + (vk - 'A'));
			if (vk >= VK_F1 && vk <= VK_F24) return static_cast<ImGuiKey>(ImGuiKey_F1 + (vk - VK_F1));
			if (vk >= VK_NUMPAD0 && vk <= VK_NUMPAD9) return static_cast<ImGuiKey>(ImGuiKey_Keypad0 + (vk - VK_NUMPAD0));
			switch (vk)
			{
			case VK_INSERT: return ImGuiKey_Insert;
			case VK_DELETE: return ImGuiKey_Delete;
			case VK_HOME: return ImGuiKey_Home;
			case VK_END: return ImGuiKey_End;
			case VK_PRIOR: return ImGuiKey_PageUp;
			case VK_NEXT: return ImGuiKey_PageDown;
			case VK_LEFT: return ImGuiKey_LeftArrow;
			case VK_RIGHT: return ImGuiKey_RightArrow;
			case VK_UP: return ImGuiKey_UpArrow;
			case VK_DOWN: return ImGuiKey_DownArrow;
			case VK_ESCAPE: return ImGuiKey_Escape;
			case VK_TAB: return ImGuiKey_Tab;
			case VK_SPACE: return ImGuiKey_Space;
			case VK_RETURN: return ImGuiKey_Enter;
			case VK_BACK: return ImGuiKey_Backspace;
			case VK_PAUSE: return ImGuiKey_Pause;
			case VK_SCROLL: return ImGuiKey_ScrollLock;
			case VK_SNAPSHOT: return ImGuiKey_PrintScreen;
			case VK_OEM_3: return ImGuiKey_GraveAccent;
			case VK_OEM_MINUS: return ImGuiKey_Minus;
			case VK_OEM_PLUS: return ImGuiKey_Equal;
			case VK_OEM_4: return ImGuiKey_LeftBracket;
			case VK_OEM_6: return ImGuiKey_RightBracket;
			case VK_OEM_1: return ImGuiKey_Semicolon;
			case VK_OEM_7: return ImGuiKey_Apostrophe;
			case VK_OEM_COMMA: return ImGuiKey_Comma;
			case VK_OEM_PERIOD: return ImGuiKey_Period;
			case VK_OEM_2: return ImGuiKey_Slash;
			case VK_OEM_5: return ImGuiKey_Backslash;
			default: return ImGuiKey_None;
			}
		}

		class FusionHost final : public Host
		{
		public:
			void attach(const FusionControl *control) { _link = FusionLink(control); _hasLink = control != nullptr; }

			// Once per frame: key edges, read only while the game's window is in front.
			void poll_keys()
			{
				DWORD pid = 0;
				const HWND foreground = GetForegroundWindow();
				GetWindowThreadProcessId(foreground, &pid);
				const bool ours = pid == GetCurrentProcessId();
				// While the menu is open Fusion Engine captures the keyboard for it, so Windows'
				// key state can miss presses; the UI's own key state has them.
				const bool uiKeys = ImGui::GetCurrentContext() != nullptr;
				for (int vk = 1; vk < 256; ++vk)
				{
					const ImGuiKey key = uiKeys ? ui_key(vk) : ImGuiKey_None;
					bool uiDown = key != ImGuiKey_None && ImGui::IsKeyDown(key);
					if (uiKeys && (vk == VK_CONTROL || vk == VK_LCONTROL || vk == VK_RCONTROL)) uiDown = ImGui::GetIO().KeyCtrl;
					if (uiKeys && (vk == VK_SHIFT || vk == VK_LSHIFT || vk == VK_RSHIFT)) uiDown = ImGui::GetIO().KeyShift;
					if (uiKeys && (vk == VK_MENU || vk == VK_LMENU || vk == VK_RMENU)) uiDown = ImGui::GetIO().KeyAlt;
					const bool down = ours && ((GetAsyncKeyState(vk) & 0x8000) != 0 || uiDown);
					_pressed[vk] = down && !_down[vk];
					_down[vk] = down;
				}
			}

			// The effects runtime may load after Fusion Engine, or not at all.
			void connect_effects()
			{
				if (_effects.connected())
					return;
				HMODULE addon = GetModuleHandleW(L"OptiShade.addon64");
				if (!addon)
					return;
				using BridgeFn = const OptiShadeEffectsBridge *(__cdecl *)();
				if (auto get = reinterpret_cast<BridgeFn>(GetProcAddress(addon, "OptiShadeEffects_Bridge")))
					_effects.connect(get());
			}

			bool key_pressed(unsigned int vk) override { return vk < 256 && _pressed[vk]; }
			bool key_down(unsigned int vk) override { return vk < 256 && _down[vk]; }
			void block_input() override {} // Fusion Engine blocks game input while its menu is open
			const char *api_name() override
			{
				const std::string api = _link.get("upscaler.api");
				return api.empty() ? "DirectX 12" : (_api = api).c_str();
			}
			Effects &effects() override { return _effects; }
			FusionLink *fusion() override { return _hasLink ? &_link : nullptr; }
			BridgeEffects &bridge_effects() { return _effects; }

		private:
			bool _down[256] = {};
			bool _pressed[256] = {};
			BridgeEffects _effects;
			FusionLink _link { nullptr };
			bool _hasLink = false;
			std::string _api;
		};

		HMODULE g_module = nullptr;

		// Diagnostics: OptiShadeOptiShadeMenu.log (a line when the menu starts, opens or
		// closes, and every 30 seconds with how often Fusion Engine called it).
		namespace diag
		{
			unsigned long long frames = 0, draws = 0, overlays = 0;
			ULONGLONG lastLine = 0;

			std::filesystem::path file()
			{
				wchar_t path[MAX_PATH] = {};
				GetModuleFileNameW(g_module, path, MAX_PATH);
				return std::filesystem::path(path).parent_path() / L"OptiShadeMenu.log";
			}

			void write(const char *text)
			{
				static bool fresh = true;
				FILE *out = nullptr;
				if (_wfopen_s(&out, file().c_str(), fresh ? L"w" : L"a") != 0 || !out)
					return;
				fresh = false;
				SYSTEMTIME t;
				GetLocalTime(&t);
				std::fprintf(out, "%02u:%02u:%02u %s\n", t.wHour, t.wMinute, t.wSecond, text);
				std::fclose(out);
			}

			void frame(bool toggled, bool wasOpen, bool open)
			{
				++frames;
				if (toggled)
					write(open ? "menu key: open" : wasOpen ? "menu key: close" : "menu key");
				const ULONGLONG now = GetTickCount64();
				if (now - lastLine >= 30000)
				{
					lastLine = now;
					char line[160];
					std::snprintf(line, sizeof(line), "called: frames=%llu draws=%llu notices=%llu open=%d context=%p", frames, draws, overlays, open ? 1 : 0, static_cast<void *>(ImGui::GetCurrentContext()));
					write(line);
				}
			}

			void count_draw() { ++draws; }
			void count_overlay() { ++overlays; }
		}
		ImGuiContext *g_context = nullptr;
		Menu g_menu;
		FusionHost g_host;

		// The menu's own fonts in Fusion Engine's atlas: the same Segoe UI as everywhere else, and the launcher's
		// Bahnschrift for headings, labels and buttons. Bahnschrift is one variable font; its named style
		// "Bold SemiCondensed" (the launcher's 700, semi-condensed) is picked by number, as FreeType reads it.
		// Without it the headings fall back to Segoe UI.
		void add_font()
		{
			wchar_t windows[MAX_PATH] = {};
			GetWindowsDirectoryW(windows, MAX_PATH);
			const std::filesystem::path fonts = std::filesystem::path(windows) / L"Fonts";
			std::error_code ec;
			const std::filesystem::path font = fonts / L"segoeui.ttf";
			if (std::filesystem::exists(font, ec))
				g_menu.uiFont = ImGui::GetIO().Fonts->AddFontFromFileTTF(font.u8string().c_str(), 18.0f);
			constexpr int BOLD_SEMICONDENSED = 10;
			const std::filesystem::path heading = fonts / L"bahnschrift.ttf";
			ImFont *headingFont = nullptr;
			if (std::filesystem::exists(heading, ec))
			{
				ImFontConfig config;
				config.FontNo = BOLD_SEMICONDENSED << 16;
				headingFont = ImGui::GetIO().Fonts->AddFontFromFileTTF(heading.u8string().c_str(), 18.0f, &config);
			}
			// Chinese, Japanese and Korean: Windows' own font for that language merged into both, for the characters Segoe UI
			// and Bahnschrift don't have. Without it the menu stays in English rather than drawing empty boxes.
			if (const wchar_t *extra = i18n::extra_font())
			{
				const std::filesystem::path file = fonts / extra;
				if (std::filesystem::exists(file, ec) && g_menu.uiFont)
				{
					ImFontConfig merge;
					merge.MergeMode = true;
					merge.DstFont = g_menu.uiFont; // merge mode otherwise takes the last font added (the heading's)
					ImGui::GetIO().Fonts->AddFontFromFileTTF(file.u8string().c_str(), 18.0f, &merge, nullptr);
					if (headingFont)
					{
						// And into the heading font.
						ImFontConfig mergeHeading;
						mergeHeading.MergeMode = true;
						mergeHeading.DstFont = headingFont;
						ImGui::GetIO().Fonts->AddFontFromFileTTF(file.u8string().c_str(), 18.0f, &mergeHeading, nullptr);
					}
				}
				else
					i18n::set_language("en");
			}
			ui::set_heading_font(headingFont);
		}
	}
}

using namespace optishade;

extern "C" __declspec(dllexport) int __cdecl OptiShadeMenu_Attach(unsigned int abi, void *imguiContext, void *allocFn, void *freeFn, void *allocUser,
	const FusionControl *control, const wchar_t *)
{
	if (abi != MENU_ABI || !imguiContext)
		return 1;
	ImGui::SetAllocatorFunctions(reinterpret_cast<ImGuiMemAllocFunc>(allocFn), reinterpret_cast<ImGuiMemFreeFunc>(freeFn), allocUser);
	g_context = static_cast<ImGuiContext *>(imguiContext);
	ImGui::SetCurrentContext(g_context);
	// No Ctrl+Tab window switcher: its darkened screen stayed until the game restarted when the key's release went to
	// the game. Set on every context Fusion Engine gives (a new one when the game rebuilds its swapchain).
	g_context->ConfigNavWindowingKeyNext = ImGuiKey_None;
	g_context->ConfigNavWindowingKeyPrev = ImGuiKey_None;
	g_host.attach(control);
	// Fusion Engine attaches again with a new UI context when the game rebuilds its
	// swapchain; the menu's settings stay, its font is added to the new atlas.
	static bool started = false;
	if (!started)
	{
		g_menu.init(g_module);
		started = true;
		diag::write("attached");
	}
	else
		diag::write("attached to a new UI context");
	add_font();
	return 0;
}

// Before Fusion Engine's ImGui frame. Bit 1: the menu opened or closed. Bit 2: notices to draw.
// Bit 4: the menu should be open; bit 8: bit 4 is sent (Fusion Engine follows it, so the
// two never drift apart even if a key press is seen twice or not at all).
extern "C" __declspec(dllexport) int __cdecl OptiShadeMenu_Frame()
{
	ImGui::SetCurrentContext(g_context);
	panels::begin_frame();
	// In VR the menu is seen on a panel in the headset, where the system's pointer isn't: it is drawn in the picture.
	{
		static bool drawn = false;
		double headset = 0.0, game = 0.0;
		const bool want = g_menu.open && panels::rates(headset, game);
		if (want != drawn)
			ImGui::GetIO().MouseDrawCursor = drawn = want;
	}
	g_host.poll_keys();
	g_host.connect_effects();
	g_host.bridge_effects().refresh();
	const bool wasOpen = g_menu.open;
	bool toggled = g_menu.update(g_host);
	diag::frame(toggled, wasOpen, g_menu.open);
#ifdef OPTISHADE_HARNESS
	// OPTISHADE_TEST_SCROLL: wheel clicks down, once the page is open, for a picture of its lower part.
	if (char wheel[8] = {}; GetEnvironmentVariableA("OPTISHADE_TEST_SCROLL", wheel, sizeof(wheel)))
	{
		static int ticks = 0;
		if (++ticks > 60 && ticks <= 60 + std::atoi(wheel))
		{
			const ImVec2 size = ImGui::GetIO().DisplaySize;
			ImGui::GetIO().AddMousePosEvent(size.x * 0.5f, size.y * 0.6f);
			ImGui::GetIO().AddMouseWheelEvent(0.0f, -1.0f);
		}
	}
	// Developer-only: the Fusion Engine test window opens the menu on a page by itself.
	static int frames = 0;
	if (++frames == 20)
	{
		char page[8] = {};
		// A page below 0 leaves the menu closed, to show the startup card and the readout on their own.
		if (GetEnvironmentVariableA("OPTISHADE_TEST_PAGE", page, sizeof(page)) && std::atoi(page) >= 0)
		{
			g_menu.go_to(std::atoi(page));
			g_menu.open = true;
			toggled = true;
		}
	}
	// OPTISHADE_TEST_SETTINGS: at frame 60 settings change, as the pages change them; with "save" Save settings
	// is pressed at 100, with "revert" Revert is, and with "close" the menu closes at 140.
	static char settingsTest[32] = {};
	if (frames == 1)
		GetEnvironmentVariableA("OPTISHADE_TEST_SETTINGS", settingsTest, sizeof(settingsTest));
	if (settingsTest[0] && frames == 60)
	{
		g_menu.settings.accent = 3;
		g_menu.settings.uiScale = 120;
		g_menu.settings.neuralKey = MenuKey { 0x75, true, false, false };
		g_menu.settings.fpsCounter = true;
		g_menu.settings.neuralAtStart = !g_menu.settings.neuralAtStart;
		g_menu.settings.screenCap = !g_menu.settings.screenCap;
		g_menu.settings.fpsLock = g_menu.settings.fpsLock ? 0 : 60;
		if (const FusionLink *link = g_host.fusion())
		{
			link->set("nr.intensity", 1.5f);
			link->set("nr.compare", true);
		}
	}
	if (frames == 100 && std::strstr(settingsTest, "save"))
		g_menu.save_settings(g_host);
	if (frames == 100 && std::strstr(settingsTest, "revert"))
		g_menu.revert_settings(g_host);
	if (frames == 140 && std::strstr(settingsTest, "close"))
	{
		g_menu.open = false;
		g_menu.closed(g_host);
		toggled = true;
	}
	// OPTISHADE_TEST_LOOK=1: from frame 80, once the effects are known, the first technique is switched as the Look
	// editor switches it (an unsaved change to the look).
	static bool lookTest = false, lookChangedByTest = false;
	if (frames == 1)
		lookTest = GetEnvironmentVariableA("OPTISHADE_TEST_LOOK", nullptr, 0) > 0;
	if (lookTest && !lookChangedByTest && frames >= 80 && !g_host.effects().techniques().empty())
	{
		const auto technique = g_host.effects().techniques().front();
		g_host.effects().set_technique(technique, !technique.enabled);
		g_menu.lookChanged = true;
		lookChangedByTest = true;
		char line[320];
		std::snprintf(line, sizeof(line), "test look change at frame %d: %s %s", frames, technique.name.c_str(), technique.enabled ? "off" : "on");
		diag::write(line);
	}
	// OPTISHADE_TEST_CLICK="<frame>:<button>": that primary button is clicked with real mouse input, as a person
	// clicks it (only while the window is in front); the menu log says where it was and what is unsaved after.
	static char clickTest[64] = {};
	static int clickFrame = -1, clickSide = 0;
	if (frames == 1 && GetEnvironmentVariableA("OPTISHADE_TEST_CLICK", clickTest, sizeof(clickTest)))
		if (char *colon = std::strchr(clickTest, ':'))
		{
			*colon = '\0';
			clickFrame = std::atoi(clickTest);
			ui::g_testTarget.label = colon + 1;
			// "<frame>:<button>:<pixels>": that far to the side of it (another control beside it)
			if (char *side = std::strchr(colon + 1, ':'))
			{
				*side = 0;
				clickSide = std::atoi(side + 1);
			}
		}
	if (clickFrame > 0 && frames >= clickFrame && frames <= clickFrame + 60)
	{
		struct Find { DWORD pid; HWND window; } find = { GetCurrentProcessId(), nullptr };
		EnumWindows([](HWND window, LPARAM data) -> BOOL {
			auto *f = reinterpret_cast<Find *>(data);
			DWORD pid = 0;
			GetWindowThreadProcessId(window, &pid);
			RECT r = {}, best = {};
			if (pid != f->pid || !IsWindowVisible(window) || !GetClientRect(window, &r))
				return TRUE;
			// The largest is the game's.
			if (!f->window || (GetClientRect(f->window, &best) && r.right * r.bottom > best.right * best.bottom))
				f->window = window;
			return TRUE;
		}, reinterpret_cast<LPARAM>(&find));
		const auto &t = ui::g_testTarget;
		const LPARAM at = MAKELPARAM(static_cast<int>(t.at.x) + clickSide, static_cast<int>(t.at.y));
		const int step = frames - clickFrame;
		char line[320];
		if (step == 0)
		{
			std::snprintf(line, sizeof(line), "test click '%s': found %d, enabled %d, at %.0f,%.0f, window %p, unsaved settings %d, unsaved look %d", t.label, t.found ? 1 : 0, t.enabled ? 1 : 0, t.at.x, t.at.y, static_cast<void *>(find.window), g_menu.settings_changed() ? 1 : 0, g_menu.lookChanged ? 1 : 0);
			diag::write(line);
		}
		// Real input (Fusion Engine reads the buttons as they are), and only while this window is in front.
		const auto send = [&](DWORD flags) {
			if (!find.window || GetForegroundWindow() != find.window)
				return;
			POINT p = { static_cast<int>(t.at.x) + clickSide, static_cast<int>(t.at.y) };
			ClientToScreen(find.window, &p);
			SetCursorPos(p.x, p.y);
			if (flags)
			{
				INPUT input = {};
				input.type = INPUT_MOUSE;
				input.mi.dwFlags = flags;
				SendInput(1, &input, sizeof(input));
			}
		};
		if (step == 0 && find.window && GetForegroundWindow() != find.window)
		{
			// Windows lets a window come to the front after a key press: a short Alt, test builds only.
			INPUT alt[2] = {};
			alt[0].type = alt[1].type = INPUT_KEYBOARD;
			alt[0].ki.wVk = alt[1].ki.wVk = VK_MENU;
			alt[1].ki.dwFlags = KEYEVENTF_KEYUP;
			SendInput(2, alt, sizeof(INPUT));
			SetForegroundWindow(find.window);
		}
		if (step == 2 || step == 4)
			send(0);
		if (step == 8)
		{
			send(MOUSEEVENTF_LEFTDOWN);
			diag::write(find.window && GetForegroundWindow() == find.window ? "test: pressed, window in front" : "test: window not in front, nothing pressed");
		}
		// A slider ("##..."): dragged across, a frame at a time, then let go.
		const bool slider = t.label[0] == '#';
		if (slider && step > 8 && step < 40 && find.window && GetForegroundWindow() == find.window)
		{
			POINT p = { static_cast<int>(t.left + (t.right - t.left) * static_cast<float>(step - 8) / 40.0f), static_cast<int>(t.at.y) };
			ClientToScreen(find.window, &p);
			SetCursorPos(p.x, p.y);
		}
		if (step == (slider ? 44 : 14))
			send(MOUSEEVENTF_LEFTUP);
		(void)at;
		if (step == 60)
		{
			std::snprintf(line, sizeof(line), "after the test click: unsaved settings %d, unsaved look %d; button hovered %d, held %d, pressed %d, covered %d; slider applied %d times", g_menu.settings_changed() ? 1 : 0, g_menu.lookChanged ? 1 : 0, t.hovered ? 1 : 0, t.active ? 1 : 0, t.clicked ? 1 : 0, t.blocked ? 1 : 0, t.applied);
			diag::write(line);
		}
	}
	// OPTISHADE_TEST_BENCH=<goal 0..2>: Best settings for this PC, started as its button does, at frame 300.
	{
		static char goal[4] = {};
		if (frames == 1)
			GetEnvironmentVariableA("OPTISHADE_TEST_BENCH", goal, sizeof(goal));
		if (goal[0] && frames == 300)
			bench::request(static_cast<bench::Goal>(std::atoi(goal)));
	}
	// OPTISHADE_TEST_KEYS="<frame>:<vk>:<mods>": a shortcut pressed with real keyboard input at that frame (mods: 1 Ctrl,
	// 2 Shift, 4 Alt), held for a few frames as a person presses it; the diagnostics say what the menu saw.
	static char keysTest[64] = {};
	static int keysFrame = -1, keysVk = 0, keysMods = 0;
	if (frames == 1 && GetEnvironmentVariableA("OPTISHADE_TEST_KEYS", keysTest, sizeof(keysTest)))
		sscanf_s(keysTest, "%d:%d:%d", &keysFrame, &keysVk, &keysMods);
	// The test window brought in front first (Windows only lets a window in front from the thread that has input).
	if (keysFrame > 0 && frames == keysFrame - 60)
	{
		struct Find { DWORD pid; HWND window; } find = { GetCurrentProcessId(), nullptr };
		EnumWindows([](HWND window, LPARAM data) -> BOOL {
			auto *f = reinterpret_cast<Find *>(data);
			DWORD pid = 0;
			GetWindowThreadProcessId(window, &pid);
			if (pid == f->pid && IsWindowVisible(window) && !f->window)
				f->window = window;
			return TRUE;
		}, reinterpret_cast<LPARAM>(&find));
		if (find.window)
		{
			const DWORD front = GetWindowThreadProcessId(GetForegroundWindow(), nullptr);
			const DWORD self = GetCurrentThreadId();
			AttachThreadInput(front, self, TRUE);
			SetForegroundWindow(find.window);
			SetFocus(find.window);
			AttachThreadInput(front, self, FALSE);
		}
	}
	if (keysFrame > 0 && (frames == keysFrame || frames == keysFrame + 8))
	{
		const bool down = frames == keysFrame;
		INPUT inputs[4] = {};
		int count = 0;
		const WORD mods[3] = { VK_CONTROL, VK_SHIFT, VK_MENU };
		auto key = [&](WORD vk) { inputs[count].type = INPUT_KEYBOARD; inputs[count].ki.wVk = vk; inputs[count].ki.dwFlags = down ? 0 : KEYEVENTF_KEYUP; ++count; };
		if (down)
		{
			for (int i = 0; i < 3; ++i) if (keysMods & (1 << i)) key(mods[i]);
			key(static_cast<WORD>(keysVk));
		}
		else
		{
			key(static_cast<WORD>(keysVk));
			for (int i = 0; i < 3; ++i) if (keysMods & (1 << i)) key(mods[i]);
		}
		// Only into this test window: never into whatever else is in front.
		DWORD pid = 0;
		GetWindowThreadProcessId(GetForegroundWindow(), &pid);
		const UINT sent = pid == GetCurrentProcessId() ? SendInput(static_cast<UINT>(count), inputs, sizeof(INPUT)) : 0;
		char line[200];
		std::snprintf(line, sizeof(line), "test keys %s: sent %u of %d, window in front %d", down ? "down" : "up", sent, count, pid == GetCurrentProcessId() ? 1 : 0);
		diag::write(line);
	}
	if (keysFrame > 0 && frames > keysFrame && frames <= keysFrame + 8)
	{
		char line[200];
		std::snprintf(line, sizeof(line), "test keys frame +%d: key %d down %d pressed %d, ctrl %d shift %d alt %d, snapshot key %u/%d%d%d, snapshot busy %d",
			frames - keysFrame, keysVk, g_host.key_down(keysVk) ? 1 : 0, g_host.key_pressed(keysVk) ? 1 : 0, g_host.key_down(VK_CONTROL) ? 1 : 0, g_host.key_down(VK_SHIFT) ? 1 : 0, g_host.key_down(VK_MENU) ? 1 : 0,
			g_menu.settings.snapshotKey.vk, g_menu.settings.snapshotKey.ctrl ? 1 : 0, g_menu.settings.snapshotKey.shift ? 1 : 0, g_menu.settings.snapshotKey.alt ? 1 : 0, g_menu.snapshot.busy() ? 1 : 0);
		diag::write(line);
	}
	// OPTISHADE_TEST_CYCLE="<ms>:<letters>": that often the next of these is done, over and over, for what stays in
	// memory: m the menu opens on its next page or closes, l the next look, r effects reload, s a snapshot, f frame
	// generation on or off.
	{
		static char cycle[64] = {};
		static int at = 0, page = 0, look = 0;
		static ULONGLONG cycledAt = GetTickCount64();
		if (frames == 1)
			GetEnvironmentVariableA("OPTISHADE_TEST_CYCLE", cycle, sizeof(cycle));
		const char *letters = std::strchr(cycle, ':');
		if (letters && letters[1] && frames > 200 && GetTickCount64() - cycledAt >= static_cast<ULONGLONG>(std::atoi(cycle)))
		{
			cycledAt = GetTickCount64();
			const char what = letters[1 + at++ % std::strlen(letters + 1)];
			if (what == 'm')
			{
				g_menu.open = !g_menu.open;
				if (g_menu.open)
					g_menu.go_to(page++ % 10);
				else
					g_menu.closed(g_host);
				toggled = true;
			}
			else if (what == 'l')
			{
				const auto looks = list_looks(looks_folder(g_menu, g_host.effects()));
				if (!looks.empty())
					g_host.effects().switch_look(looks[look++ % looks.size()]);
			}
			else if (what == 'r')
				g_host.effects().reload();
			else if (what == 's')
				g_menu.snapshot.request(g_host.effects(), g_host.fusion());
			else if (what == 'f')
				if (const FusionLink *link = g_host.fusion())
					link->set("fg.enabled", !link->get_bool("fg.enabled"));
			char line[64];
			std::snprintf(line, sizeof(line), "test cycle %d: %c", at, what);
			diag::write(line);
		}
	}
	// OPTISHADE_TEST_FG="600:2;1200:4": the multiplier picked as the menu does, at those frames (0 = off; 100 and 101: neural rendering off and on; 300: a snapshot).
	static char script[128] = {};
	if (frames == 1)
		GetEnvironmentVariableA("OPTISHADE_TEST_FG", script, sizeof(script));
	for (const char *at = script; at && *at; at = std::strchr(at, ';') ? std::strchr(at, ';') + 1 : nullptr)
	{
		int frame = 0, multiplier = 0;
		if (sscanf_s(at, "%d:%d", &frame, &multiplier) == 2 && frame == frames)
			if (const FusionLink *link = g_host.fusion())
			{
				// 400: the frame generation test, 401: Measure, as their buttons start them.
				if (multiplier == 400 || multiplier == 401)
				{
					perftest::request(multiplier == 400 ? perftest::Kind::frames : perftest::Kind::measure);
					continue;
				}
				// 300: a snapshot, as the snapshot key takes one.
				if (multiplier == 300)
				{
					g_menu.snapshot.request(g_host.effects(), link);
					continue;
				}
				if (multiplier >= 100)
				{
					// 200 and above: the model's resolution, in percent over 200
					if (multiplier >= 200)
						link->set("nr.scale", (multiplier - 200) / 100.0f);
					else
						link->set("nr.enabled", multiplier == 101);
					continue;
				}
				if (multiplier >= 2)
					link->set("fg.multiplier", multiplier);
				link->set("fg.enabled", multiplier >= 2);
			}
	}
#endif
	// The startup card, once the game has been drawing for a moment (the effects
	// runtime and the upscaler report by then). Each line says only what is proven.
	static unsigned long long shownAt = 0;
	if (shownAt == 0 && diag::frames >= 120)
	{
		shownAt = diag::frames;
		FusionLink *link = g_host.fusion();
		const std::string upscaler = link ? link->get("upscaler.name") : std::string();
		std::vector<splash::Line> lines;
		// startup_notice translates the marked words; the API and upscaler names stay as they are.
		lines.push_back({ TR_MARK("Graphics"), g_host.api_name() });
		lines.push_back({ TR_MARK("Upscaling"), upscaler.empty() ? TR_MARK("Waiting for the game") : upscaler, !upscaler.empty() });
		lines.push_back({ TR_MARK("Image Effects"), g_host.bridge_effects().connected() ? TR_MARK("Connected") : TR_MARK("Not running"), g_host.bridge_effects().connected() });
		g_menu.startup_notice(TR_MARK("Fusion Engine connected"), std::move(lines));
		diag::write("startup card shown");
	}
	return (toggled ? 1 : 0) | (toast::active() || splash::active() || monitor::overlay_wanted(g_menu.settings) || bench::running() ? 2 : 0) | (g_menu.open ? 4 : 0) | 8;
}

extern "C" __declspec(dllexport) void __cdecl OptiShadeMenu_DrawOverlay()
{
	diag::count_overlay();
	ImGui::SetCurrentContext(g_context);
	g_menu.draw_overlay();
}

// While the menu is open. Returns 0 when the menu closed itself (Close button).
extern "C" __declspec(dllexport) int __cdecl OptiShadeMenu_Draw()
{
	diag::count_draw();
	ImGui::SetCurrentContext(g_context);
	// The menu's own state decides; Fusion Engine draws it only while that says open.
	g_menu.draw_window(g_host);
	panels::end_menu(static_cast<ImGuiContext *>(g_context));
	if (!g_menu.open)
		g_menu.settings.remember();
	return g_menu.open ? 1 : 0;
}

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID)
{
	if (reason == DLL_PROCESS_ATTACH)
	{
		g_module = module;
		DisableThreadLibraryCalls(module);
	}
	else if (reason == DLL_PROCESS_DETACH)
		g_menu.settings.remember();
	return TRUE;
}
