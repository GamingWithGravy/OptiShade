#include "monitor.h"
#include "headset_panels.h"
#include "i18n.h"
#include "settings.h"
#include "theme.h"
#include "widgets.h"

#include <Windows.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>

namespace optishade::monitor
{
	namespace
	{
		using clock = std::chrono::steady_clock;

		// The few management library calls used, loaded at run time from the driver.
		struct Nvml
		{
			using Device = void *;
			struct Utilization { unsigned int gpu, memory; };
			struct Memory { unsigned long long total, free, used; };

			HMODULE module = nullptr;
			Device device = nullptr;
			bool tried = false, ready = false;
			int (*init)() = nullptr;
			int (*handle)(unsigned int, Device *) = nullptr;
			int (*name)(Device, char *, unsigned int) = nullptr;
			int (*temperature)(Device, int, unsigned int *) = nullptr;
			int (*utilization)(Device, Utilization *) = nullptr;
			int (*clocks)(Device, int, unsigned int *) = nullptr;
			int (*memory)(Device, Memory *) = nullptr;
			int (*power)(Device, unsigned int *) = nullptr;

			template <typename F>
			void get(F &fn, const char *symbol) { fn = reinterpret_cast<F>(GetProcAddress(module, symbol)); }

			void start(std::string &gpuName)
			{
				tried = true;
				// Only the copy in System32 that the NVIDIA driver installs.
				wchar_t system[MAX_PATH] = {};
				GetSystemDirectoryW(system, MAX_PATH);
				module = LoadLibraryExW((std::wstring(system) + L"\\nvml.dll").c_str(), nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
				if (!module)
					return;
				get(init, "nvmlInit_v2");
				get(handle, "nvmlDeviceGetHandleByIndex_v2");
				get(name, "nvmlDeviceGetName");
				get(temperature, "nvmlDeviceGetTemperature");
				get(utilization, "nvmlDeviceGetUtilizationRates");
				get(clocks, "nvmlDeviceGetClockInfo");
				get(memory, "nvmlDeviceGetMemoryInfo");
				get(power, "nvmlDeviceGetPowerUsage");
				if (!init || !handle || init() != 0 || handle(0, &device) != 0)
					return;
				char text[96] = {};
				if (name && name(device, text, sizeof(text)) == 0)
					gpuName = text;
				ready = true;
			}
		};

		Readings g_readings;
		Nvml g_nvml;
		clock::time_point g_last = clock::now();
		clock::time_point g_windowStart = g_last;
		clock::time_point g_lastSample {};
		int g_frames = 0;
		float g_worst = 0.0f;
		bool g_keepReading = false;
		unsigned long long g_idle = 0, g_kernel = 0, g_user = 0;

		unsigned long long ticks(const FILETIME &t) { return (static_cast<unsigned long long>(t.dwHighDateTime) << 32) | t.dwLowDateTime; }

		void sample_hardware()
		{
			Readings &r = g_readings;
			FILETIME idle, kernel, user;
			if (GetSystemTimes(&idle, &kernel, &user))
			{
				const unsigned long long i = ticks(idle), k = ticks(kernel), u = ticks(user);
				const unsigned long long busy = (k - g_kernel) + (u - g_user);
				if (g_kernel && busy > 0)
					r.cpuUse = static_cast<int>(100.0 * (1.0 - static_cast<double>(i - g_idle) / static_cast<double>(busy)) + 0.5);
				g_idle = i; g_kernel = k; g_user = u;
			}
			MEMORYSTATUSEX memory = { sizeof(memory) };
			if (GlobalMemoryStatusEx(&memory))
			{
				r.ramTotal = memory.ullTotalPhys;
				r.ramUsed = memory.ullTotalPhys - memory.ullAvailPhys;
			}
			if (!g_nvml.tried)
				g_nvml.start(r.gpuName);
			if (!g_nvml.ready)
				return;
			r.gpuKnown = true;
			unsigned int value = 0;
			r.gpuTemp = g_nvml.temperature && g_nvml.temperature(g_nvml.device, 0, &value) == 0 ? static_cast<int>(value) : -1;
			Nvml::Utilization use {};
			r.gpuUse = g_nvml.utilization && g_nvml.utilization(g_nvml.device, &use) == 0 ? static_cast<int>(use.gpu) : -1;
			r.gpuClock = g_nvml.clocks && g_nvml.clocks(g_nvml.device, 0, &value) == 0 ? static_cast<int>(value) : -1;
			r.memClock = g_nvml.clocks && g_nvml.clocks(g_nvml.device, 2, &value) == 0 ? static_cast<int>(value) : -1;
			r.gpuPower = g_nvml.power && g_nvml.power(g_nvml.device, &value) == 0 ? static_cast<int>(value / 1000) : -1;
			Nvml::Memory vram {};
			if (g_nvml.memory && g_nvml.memory(g_nvml.device, &vram) == 0)
			{
				r.vramTotal = vram.total;
				r.vramUsed = vram.used;
			}
		}

		std::string gib(uint64_t bytes)
		{
			char text[32];
			std::snprintf(text, sizeof(text), "%.1f GB", static_cast<double>(bytes) / (1024.0 * 1024.0 * 1024.0));
			return text;
		}
	}

	static float g_shownEach = 1.0f;
	void frames_shown(float each) { g_shownEach = each > 1.0f && each < 7.0f ? each : 1.0f; }

	void tick(const Settings &settings)
	{
		const auto now = clock::now();
		const float ms = std::chrono::duration<float, std::milli>(now - g_last).count();
		g_last = now;
		++g_frames;
		g_worst = std::max(g_worst, ms);
		const float window = std::chrono::duration<float>(now - g_windowStart).count();
		if (window >= 0.5f)
		{
			g_readings.fps = g_frames / window;
			g_readings.frameMs = window * 1000.0f / static_cast<float>(g_frames);
			g_readings.shownFps = g_readings.fps * g_shownEach;
			g_readings.shownMs = g_readings.frameMs / g_shownEach;
			g_readings.worstMs = g_worst;
			g_frames = 0;
			g_worst = 0.0f;
			g_windowStart = now;
		}
		// Hardware once a second, and only while someone can see it or the benchmark measures it.
		if ((settings.hardwareMonitor > 0 || g_keepReading) && now - g_lastSample >= std::chrono::seconds(1))
		{
			g_lastSample = now;
			sample_hardware();
		}
	}

	const Readings &readings() { return g_readings; }

	void keep_reading(bool on) { g_keepReading = on; }

	int screen_rate()
	{
		static int rate = 0;
		static clock::time_point next {};
		const auto now = clock::now();
		if (now < next)
			return rate;
		next = now + std::chrono::seconds(3);
		// The game's own window: the foreground one belongs to it while the menu is open.
		HWND window = GetForegroundWindow();
		DWORD process = 0;
		GetWindowThreadProcessId(window, &process);
		if (process != GetCurrentProcessId())
			return rate;
		MONITORINFOEXW monitor = {};
		monitor.cbSize = sizeof(monitor);
		DEVMODEW mode = {};
		mode.dmSize = sizeof(mode);
		// 0 and 1 mean the hardware's default, which says nothing.
		if (GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor) && EnumDisplaySettingsW(monitor.szDevice, ENUM_CURRENT_SETTINGS, &mode) && mode.dmDisplayFrequency > 1)
			rate = static_cast<int>(mode.dmDisplayFrequency);
		return rate;
	}

	unsigned int enough_frames(double shown, unsigned int multiplier, int screen)
	{
		if (multiplier < 3 || screen < 30 || shown < screen * 1.05)
			return 0;
		const double game = shown / multiplier;
		if (game < 5.0)
			return 0;
		const unsigned int enough = std::max(2u, static_cast<unsigned int>(std::ceil(screen / game - 0.02)));
		return enough < multiplier ? enough : 0;
	}

	const char *gpu_note()
	{
		if (g_readings.gpuKnown)
			return "";
		if (!g_nvml.tried)
			return tr("Turn on the hardware monitor to see graphics card readings.");
		return tr("Graphics card readings need an NVIDIA card. CPU and memory still show.");
	}

	std::string fps_line(const Settings &settings, double fps, double frameMs)
	{
		char line[96];
		if (settings.fpsNumber)
			std::snprintf(line, sizeof(line), "%.0f", fps);
		else if (settings.fpsOnly)
			std::snprintf(line, sizeof(line), tr("%.0f FPS"), fps);
		else
			std::snprintf(line, sizeof(line), tr("%.0f FPS   %.1f ms"), fps, frameMs);
		return line;
	}

	bool overlay_wanted(const Settings &settings) { return settings.fpsCounter || settings.hardwareMonitor > 0; }

	void draw_overlay(Settings &settings, bool movable)
	{
		if (!overlay_wanted(settings))
			return;
		const Readings &r = g_readings;
		char line[160];
		std::string lines[12];
		int count = 0;
		auto add = [&](const char *text) { if (count < 12) lines[count++] = text; };
		// Each line is its label (words, dimmed) then its reading: the split is at the first digit, so a translation
		// keeps the label before the number.
		if (settings.fpsCounter)
		{
			// In VR, first what the headset gets: the game's own rate on the screen isn't it.
			if (double headset = 0.0, game = 0.0; panels::rates(headset, game))
			{
				if (game > 0.0)
					std::snprintf(line, sizeof(line), tr("Headset %.0f FPS   game %.0f"), headset, game);
				else
					std::snprintf(line, sizeof(line), tr("Headset %.0f FPS"), headset);
				add(line);
			}
			add(fps_line(settings, r.shownFps, r.shownMs).c_str());
		}
		const int level = settings.hardwareMonitor;
		if (level >= 1)
		{
			if (r.gpuKnown)
			{
				std::snprintf(line, sizeof(line), tr("GPU  %d%%   %d°C"), r.gpuUse, r.gpuTemp);
				add(line);
			}
			std::snprintf(line, sizeof(line), tr("CPU  %d%%"), r.cpuUse);
			add(line);
		}
		if (level >= 2)
		{
			if (r.gpuKnown && r.vramTotal)
			{
				std::snprintf(line, sizeof(line), tr("VRAM %s / %s"), gib(r.vramUsed).c_str(), gib(r.vramTotal).c_str());
				add(line);
			}
			if (r.ramTotal)
			{
				std::snprintf(line, sizeof(line), tr("RAM  %s / %s"), gib(r.ramUsed).c_str(), gib(r.ramTotal).c_str());
				add(line);
			}
		}
		if (level >= 3)
		{
			if (r.gpuKnown)
			{
				std::snprintf(line, sizeof(line), tr("Clock %d MHz   Memory %d MHz"), r.gpuClock, r.memClock);
				add(line);
				if (r.gpuPower >= 0)
				{
					std::snprintf(line, sizeof(line), tr("Power %d W"), r.gpuPower);
					add(line);
				}
			}
			std::snprintf(line, sizeof(line), tr("Slowest frame %.1f ms"), r.worstMs);
			add(line);
		}
		if (!count)
			return;

		const Palette &c = ui::colors();
		const float u = ImGui::GetFontSize() * 0.85f * static_cast<float>(settings.overlayScale) / 100.0f;
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		// The launcher's studio style: the FPS line in the heading font, a little larger; the rest as a label and its value.
		const bool fpsFirst = settings.fpsCounter;
		const float fpsSize = u * 1.12f;
		// Text measured in the font and size it is drawn with.
		ImFont *const font = ImGui::GetFont();
		const auto measure = [&](const char *begin, const char *end = nullptr) {
			ImGui::PushFont(font, u);
			const float w = ImGui::CalcTextSize(begin, end).x;
			ImGui::PopFont();
			return w;
		};
		float width = 0.0f;
		for (int i = 0; i < count; ++i)
			width = std::max(width, i == 0 && fpsFirst ? ui::strong_width(fpsSize, lines[i].c_str()) : measure(lines[i].c_str()));
		const ImVec2 size(width * 1.08f + u * 2.1f, count * u * 1.3f + u * 0.9f + (fpsFirst ? u * 0.15f : 0.0f));
		const float margin = u * 1.0f;
		const int corner = std::clamp(settings.overlayCorner, 0, 4);
		ImVec2 at = corner == 4
			? ImVec2(settings.overlayX * display.x, settings.overlayY * display.y)
			: ImVec2(corner % 2 ? display.x - size.x - margin : margin, corner >= 2 ? display.y - size.y - margin : margin);
		// Keep it on screen whatever the resolution.
		at.x = std::clamp(at.x, 0.0f, std::max(0.0f, display.x - size.x));
		at.y = std::clamp(at.y, 0.0f, std::max(0.0f, display.y - size.y));

		// With the menu open: drag the readout to move it, drag its corner to resize it.
		static bool moving = false, resizing = false;
		static ImVec2 grab;
		static float startScale = 100.0f, startY = 0.0f;
		const ImVec2 mouse = ImGui::GetIO().MousePos;
		const float grip = u * 1.1f;
		const bool overBox = mouse.x >= at.x && mouse.y >= at.y && mouse.x <= at.x + size.x && mouse.y <= at.y + size.y;
		const bool overGrip = overBox && mouse.x >= at.x + size.x - grip && mouse.y >= at.y + size.y - grip;
		if (!movable)
			moving = resizing = false;
		else
		{
			if (ImGui::IsMouseClicked(ImGuiMouseButton_Left) && overBox)
			{
				resizing = overGrip;
				moving = !overGrip;
				grab = ImVec2(mouse.x - at.x, mouse.y - at.y);
				startScale = static_cast<float>(settings.overlayScale);
				startY = mouse.y;
			}
			if (ImGui::IsMouseDown(ImGuiMouseButton_Left))
			{
				if (moving)
				{
					settings.overlayCorner = 4;
					settings.overlayX = std::clamp((mouse.x - grab.x) / std::max(1.0f, display.x), 0.0f, 0.98f);
					settings.overlayY = std::clamp((mouse.y - grab.y) / std::max(1.0f, display.y), 0.0f, 0.98f);
				}
				else if (resizing)
					settings.overlayScale = std::clamp(static_cast<int>(startScale + (mouse.y - startY) / std::max(1.0f, size.y) * startScale), 60, 250);
			}
			else if (moving || resizing)
			{
				moving = resizing = false;
			}
			if (overBox || moving || resizing)
				ImGui::SetMouseCursor(overGrip || resizing ? ImGuiMouseCursor_ResizeNWSE : ImGuiMouseCursor_ResizeAll);
		}
		panels::counter(at, size); // for the headset's panel
		ImDrawList *draw = ImGui::GetForegroundDrawList();
		// The rail's near-black, leaf corners and the duotone bar down the left, like the menu's page list.
		// Background: solid, see-through, or none (numbers only: the outline and grip show only while the mouse is over it
		// with the menu open, to move or resize it).
		const int background = std::clamp(settings.overlayBackground, 0, 2);
		const bool handles = movable && (background < 2 || overBox || moving || resizing);
		if (background < 2)
		{
			const float alpha = background == 0 ? 0.86f : 0.38f;
			ui::leaf(draw, at, ImVec2(at.x + size.x, at.y + size.y), ImGui::ColorConvertFloat4ToU32(ImVec4(c.sidebar.x, c.sidebar.y, c.sidebar.z, alpha)), u * 0.9f);
		}
		if (background < 2 || handles)
			ui::leaf_line(draw, at, ImVec2(at.x + size.x, at.y + size.y), ImGui::ColorConvertFloat4ToU32(movable && (overBox || moving || resizing) ? c.accent : c.line), u * 0.9f);
		if (background == 0)
			ui::duo(draw, ImVec2(at.x + u * 0.4f, at.y + u * 0.6f), ImVec2(at.x + u * 0.58f, at.y + size.y - u * 0.6f), u * 0.09f, 1.0f, true);
		if (handles)
		{
			// The resize grip in the bottom-right corner.
			const ImVec2 corner2(at.x + size.x - u * 0.3f, at.y + size.y - u * 0.3f);
			draw->AddTriangleFilled(corner2, ImVec2(corner2.x - u * 0.7f, corner2.y), ImVec2(corner2.x, corner2.y - u * 0.7f), ImGui::ColorConvertFloat4ToU32(overGrip || resizing ? c.accent : c.lineStrong));
		}
		const float left = at.x + u * 1.1f;
		// Text with no background behind it gets a dark edge, so it reads over a bright sky.
		if (background == 2)
		{
			const ImU32 shade = IM_COL32(0, 0, 0, 200);
			const float d = std::max(1.0f, u * 0.08f);
			for (int i = 0; i < count; ++i)
			{
				const float y = at.y + u * 0.45f + i * u * 1.3f + (fpsFirst && i > 0 ? u * 0.15f : 0.0f);
				for (const ImVec2 off : { ImVec2(d, d), ImVec2(-d, d), ImVec2(d, -d), ImVec2(-d, -d) })
				{
					if (i == 0 && fpsFirst)
						ui::strong_text(draw, fpsSize, ImVec2(left + off.x, y - u * 0.05f + off.y), shade, lines[i].c_str());
					else
						draw->AddText(font, u, ImVec2(left + off.x, y + off.y), shade, lines[i].c_str());
				}
			}
		}
		for (int i = 0; i < count; ++i)
		{
			const float y = at.y + u * 0.45f + i * u * 1.3f + (fpsFirst && i > 0 ? u * 0.15f : 0.0f);
			const std::string &text = lines[i];
			if (i == 0 && fpsFirst)
			{
				ui::strong_text(draw, fpsSize, ImVec2(left, y - u * 0.05f), ImGui::ColorConvertFloat4ToU32(c.accentLight), text.c_str());
				continue;
			}
			// The words before the first number are the label, dimmed; the reading itself in full white.
			const size_t split = text.find_first_of("0123456789");
			if (split == std::string::npos || split == 0)
			{
				draw->AddText(font, u, ImVec2(left, y), ImGui::ColorConvertFloat4ToU32(c.text), text.c_str());
				continue;
			}
			const char *begin = text.c_str();
			draw->AddText(font, u, ImVec2(left, y), ImGui::ColorConvertFloat4ToU32(c.muted), begin, begin + split);
			draw->AddText(font, u, ImVec2(left + measure(begin, begin + split), y), ImGui::ColorConvertFloat4ToU32(c.text), begin + split);
		}
	}
}
