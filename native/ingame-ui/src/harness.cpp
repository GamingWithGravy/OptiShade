// Developer-only screenshot tour, compiled only with OPTISHADE_HARNESS.
// Opens the menu, shows each page for a moment, saves a screenshot of it
// (taken after the UI is drawn) and then closes the test host.
#ifdef OPTISHADE_HARNESS

#include "menu.h"
#include <Windows.h>
#include <chrono>
#include <cstdio>

namespace optishade::harness
{
	namespace
	{
		Menu *s_menu = nullptr;
		Host *s_host = nullptr;
		float s_time = -2.0f; // give the effects time to load first
		int s_page = 0;
		int s_frames = 0;       // frames drawn on the current page
		bool s_shot = false;
		// A page needs both time (animations settle) and frames (the test window can be
		// throttled while it sits behind other windows, so seconds alone aren't enough).
		constexpr float SECONDS_PER_PAGE = 1.2f;
		constexpr int FRAMES_PER_PAGE = 60;
		const char *SHOT_NAMES[page_count] = { "home", "effects", "editor", "performance", "neural", "settings", "monitoring", "cockpit", "keybinds" };

		void on_present(reshade::api::effect_runtime *runtime)
		{
			if (!s_menu)
				return;
			// The UI clock isn't available outside a UI frame, so time the tour with the system clock.
			static auto last = std::chrono::steady_clock::now();
			const auto now = std::chrono::steady_clock::now();
			s_time += std::chrono::duration<float>(now - last).count();
			last = now;
			// Progress file, so a stuck run shows where it stopped.
			static int s_beat = 0;
			if (++s_beat % 30 == 1)
			{
				FILE *file = nullptr;
				if (fopen_s(&file, "harness-progress.txt", "w") == 0 && file)
				{
					std::fprintf(file, "frame %d page %d frames-on-page %d time %.2f shot %d\n", s_beat, s_page, s_frames, s_time, s_shot ? 1 : 0);
					std::fclose(file);
				}
			}
			if (s_page == page_count)
			{
				// Switching looks with unsaved edits: the menu asks first.
				if (s_time <= 0.0f)
					return;
				if (s_menu->pendingLook.empty() && !s_shot)
				{
					s_menu->open = true;
					s_menu->go_to(page_effects);
					s_menu->lookChanged = true;
					for (const auto &look : list_looks(looks_folder(*s_menu, s_host->effects())))
						if (!same_look(look, current_look(s_host->effects())))
						{
							switch_look(*s_menu, s_host->effects(), look, "Look: " + look.stem().u8string());
							break;
						}
				}
				++s_frames;
				const bool settled = s_time > SECONDS_PER_PAGE * 0.8f && s_frames > FRAMES_PER_PAGE * 0.8f;
				if (!s_shot && settled)
				{
					runtime->save_screenshot("prompt");
					s_shot = true;
				}
				if (s_shot && s_time > SECONDS_PER_PAGE && s_frames > FRAMES_PER_PAGE)
				{
					// Keep editing.
					s_menu->pendingLook.clear();
					s_menu->lookChanged = false;
					++s_page;
					s_time = 0.0f;
					s_frames = 0;
					s_shot = false;
				}
				return;
			}
			if (s_page > page_count)
			{
				// Last stage: take a real snapshot through the menu, then a picture
				// of the screen showing its notice.
				static bool requested = false, toastShot = false;
				if (!requested)
				{
					s_menu->open = false;
					s_menu->snapshot.request(s_host->effects());
					requested = true;
					s_time = 0.0f;
				}
				if (!toastShot && !s_menu->snapshot.busy() && s_time > 1.0f)
				{
					runtime->save_screenshot("toast");
					toastShot = true;
					s_time = 0.0f;
				}
				if ((toastShot && s_time > 1.0f) || s_time > 25.0f)
					ExitProcess(0);
				return;
			}
			s_menu->open = true;
			s_menu->go_to(s_page);
			if (s_time > 0.0f)
				++s_frames;
			const bool settled = s_time > SECONDS_PER_PAGE * 0.8f && s_frames > FRAMES_PER_PAGE * 0.8f;
			if (!s_shot && settled)
			{
				runtime->save_screenshot(SHOT_NAMES[s_page]);
				s_shot = true;
			}
			if (s_shot && s_time > SECONDS_PER_PAGE && s_frames > FRAMES_PER_PAGE)
			{
				++s_page;
				s_time = 0.0f;
				s_frames = 0;
				s_shot = false;
			}
		}
	}

	void start(Menu &menu, Host &host)
	{
		s_menu = &menu;
		s_host = &host;
		reshade::register_event<reshade::addon_event::reshade_present>(&on_present);
	}
}

#endif
