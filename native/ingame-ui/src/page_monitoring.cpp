// Monitoring: an FPS counter and a hardware monitor drawn over the game.
#include "menu.h"
#include "monitor.h"
#include "widgets.h"
#include "i18n.h"

#include <algorithm>
#include <cstdio>
#include <string>

namespace optishade
{
	namespace
	{
		constexpr const char *LEVELS[] = { TR_MARK("Off"), TR_MARK("Simple"), TR_MARK("Normal"), TR_MARK("Advanced") };
		constexpr const char *BACKGROUNDS[] = { TR_MARK("Solid"), TR_MARK("See-through"), TR_MARK("None") };
		constexpr const char *CORNERS[] = { TR_MARK("Top left"), TR_MARK("Top right"), TR_MARK("Bottom left"), TR_MARK("Bottom right"), TR_MARK("Where you dragged it") };

		// Items are translated where shown; each keeps its place as its ID.
		bool combo(const char *id, int *value, const char *const *items, int count)
		{
			bool changed = false;
			if (ImGui::BeginCombo(id, tr(items[*value])))
			{
				for (int i = 0; i < count; ++i)
				{
					const std::string label = std::string(tr(items[i])) + "###item-" + std::to_string(i);
					if (ImGui::Selectable(label.c_str(), i == *value))
					{
						*value = i;
						changed = true;
					}
				}
				ImGui::EndCombo();
			}
			return changed;
		}

		std::string gb(uint64_t bytes)
		{
			char text[32];
			std::snprintf(text, sizeof(text), "%.1f GB", static_cast<double>(bytes) / (1024.0 * 1024.0 * 1024.0));
			return text;
		}

		// "12.3 GB of 16.0 GB"
		std::string share(uint64_t used, uint64_t total)
		{
			char text[160];
			std::snprintf(text, sizeof(text), tr("%s of %s"), gb(used).c_str(), gb(total).c_str());
			return text;
		}

		std::string number(int value, const char *unit)
		{
			if (value < 0)
				return tr("Unavailable");
			return std::to_string(value) + unit;
		}
	}

	void draw_monitoring(Menu &menu, Host &host)
	{
		ui::page_title(tr("Monitoring"), tr("A small readout over the game showing your frame rate and how hard your GPU and CPU are working."));
		Settings &s = menu.settings;
		const monitor::Readings &r = monitor::readings();

		ui::card("##fps", tr("FPS counter"), tr("Frames per second and frame time"), [&] {
			ui::setting_row(tr("Show FPS counter"), nullptr, [&] {
				ui::switch_pill("##fpson", &s.fpsCounter);
			});
			ImGui::Separator();
			ui::setting_row(tr("FPS only"), tr("Leave out the frame time in milliseconds."), [&] {
				ui::switch_pill("##fpsonly", &s.fpsOnly);
			});
			ImGui::Separator();
			ui::setting_row(tr("Number only"), tr("Show just the frame rate as a number, with no text."), [&] {
				ui::switch_pill("##fpsnumber", &s.fpsNumber);
			});
			ImGui::Separator();
			ui::setting_row(tr("Background"), tr("Behind the readout. None shows just the numbers."), [&] {
				combo("##overlaybg", &s.overlayBackground, BACKGROUNDS, 3);
			});
			ImGui::Separator();
			char fps[64];
			std::snprintf(fps, sizeof(fps), "%.0f FPS  \xC2\xB7  %.1f ms", r.shownFps, r.shownMs);
			ui::status_row(ui::Icon::performance, tr("Right now"), fps, ui::Tone::accent);
			char worst[48];
			std::snprintf(worst, sizeof(worst), "%.1f ms", r.worstMs);
			ui::status_row(ui::Icon::chart, tr("Slowest frame (last half second)"), worst);
		});

		ui::card("##hardware", tr("Hardware monitor"), tr("Read from inside the game, no extra software needed"), [&] {
			ui::setting_row(tr("Detail"), tr("Simple: usage and temperature. Normal adds memory. Advanced adds clocks, power and frame spikes."), [&] {
				combo("##level", &s.hardwareMonitor, LEVELS, 4);
			});
			ImGui::Separator();
			ui::setting_row(tr("Position"), tr("Or drag the readout itself while this menu is open."), [&] {
				combo("##corner", &s.overlayCorner, CORNERS, s.overlayCorner == 4 ? 5 : 4);
			});
			ImGui::Separator();
			ui::setting_row(tr("Size"), tr("Or drag the readout's bottom-right corner while this menu is open."), [&] {
				if (ui::track_int("##overlayscale", &s.overlayScale, 60, 250, "%d%%"))
					s.overlayScale = std::clamp(s.overlayScale, 60, 250); // a typed number can be anything
			});
			if (s.hardwareMonitor == 0)
				return;
			ImGui::Separator();
			if (r.gpuKnown)
			{
				ui::status_row(ui::Icon::display, tr("Graphics card"), r.gpuName.empty() ? "NVIDIA" : r.gpuName.c_str());
				ui::status_row(ui::Icon::chart, tr("GPU usage"), number(r.gpuUse, "%").c_str());
				ui::status_row(ui::Icon::info, tr("GPU temperature"), number(r.gpuTemp, "\xC2\xB0" "C").c_str(), r.gpuTemp >= 83 ? ui::Tone::warn : ui::Tone::neutral);
				if (r.vramTotal)
					ui::status_row(ui::Icon::layers, tr("Video memory"), share(r.vramUsed, r.vramTotal).c_str());
				ui::status_row(ui::Icon::performance, tr("GPU clock"), number(r.gpuClock, " MHz").c_str());
				ui::status_row(ui::Icon::info, tr("Power"), number(r.gpuPower, " W").c_str());
			}
			ui::status_row(ui::Icon::chart, tr("CPU usage"), number(r.cpuUse, "%").c_str());
			ui::status_row(ui::Icon::info, tr("CPU temperature"), tr("Unavailable"));
			if (r.ramTotal)
				ui::status_row(ui::Icon::layers, tr("Memory"), share(r.ramUsed, r.ramTotal).c_str());
			const char *note = monitor::gpu_note();
			if (*note)
				ui::note(note);
			ui::note(tr("Windows doesn't share CPU temperature without extra software running, so OptiShade doesn't show it."));
		});

		// The GPU crash recorder (Fusion Engine, DirectX 12 games): for crash reports, from the next start.
		if (const FusionLink *link = host.fusion(); link != nullptr && !link->get("gpu.recorder").empty())
		{
			ui::card("##gpurecorder", tr("GPU crash recorder"), tr("Helps track down graphics card crashes"), [&] {
				char help[1024];
				std::snprintf(help, sizeof(help), tr("If the game crashes because the graphics card stopped, OptiShade writes what it was doing to %s, for the Troubleshooter. It costs a little performance, so only turn it on while you're chasing a crash. DirectX 12 games only."), "GPU crash.log");
				ui::setting_row(tr("Record GPU crashes"), help, [&] {
					bool on = link->get_bool("gpu.recorder");
					if (ui::switch_pill("##gpurecorder", &on))
						link->set("gpu.recorder", on);
				});
				ui::note(tr("Press Save settings, then restart the game to start recording."));
			});
		}
	}
}
