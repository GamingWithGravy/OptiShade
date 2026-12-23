#include "menu.h"
#include "benchmark.h"
#include "perf_test.h"
#include "i18n.h"
#include "headset_panels.h"
#include "monitor.h"
#include "widgets.h"
#include "toast.h"
#include "joystick.h"
#include "companions.h"
#include "memory_watch.h"
#include "mfg_guard.h"

#include <Windows.h>
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <fstream>
#include <vector>
#include <string>

namespace optishade
{
	// Same text size in both hosts (their UI libraries differ in how a base size is set).
	constexpr float BASE_FONT_SIZE = 18.0f;

	namespace
	{
		struct PageInfo { const char *label; ui::Icon icon; };
		constexpr PageInfo PAGES[page_count] = {
			{ TR_MARK("Home"), ui::Icon::home },
			{ TR_MARK("Image effects"), ui::Icon::effects },
			{ TR_MARK("Look editor"), ui::Icon::editor },
			{ TR_MARK("Performance"), ui::Icon::performance },
			{ TR_MARK("Neural rendering"), ui::Icon::neural },
			{ TR_MARK("Settings"), ui::Icon::settings },
			{ TR_MARK("Monitoring"), ui::Icon::chart },
			{ TR_MARK("Glass cockpit"), ui::Icon::cockpit },
			{ TR_MARK("Keys"), ui::Icon::keys },
		};

		// The page list, in the live release's order, under the launcher's section names.
		// The Look editor isn't listed: it opens from Image effects.
		struct NavEntry { const char *section; int page; };
		constexpr NavEntry NAV[] = {
			{ TR_MARK("Workspace"), page_home },
			{ TR_MARK("OptiShade"), page_performance },
			{ nullptr, page_neural },
			{ nullptr, page_effects },
			{ TR_MARK("Manage"), page_monitoring },
			{ nullptr, page_keybinds },
			{ nullptr, page_settings },
		};

		// Third-party add-ons with in-game controls. They're listed under "Your add-ons" at the
		// bottom of the page list, in their own scrolling area, and only when installed here.
		struct AddonEntry { int page; bool (*installed)(const Settings &); };
		constexpr AddonEntry ADDONS[] = {
			{ page_cockpit, &glassfix_installed },
		};
		// From this many add-ons on, a search box appears above them.
		constexpr size_t ADDON_SEARCH_FROM = 5;

		// What "Find a setting" can jump to: a name, extra words people might type, and the page.
		struct SearchEntry { const char *label; const char *words; int page; };
		constexpr SearchEntry SEARCH[] = {
			{ TR_MARK("Switch look"), "preset look change load choose", page_effects },
			{ TR_MARK("Save as a new look"), "preset save copy new name", page_effects },
			{ TR_MARK("Image effects on or off"), "effects enable disable toggle shaders", page_effects },
			{ TR_MARK("Look hot-swap"), "hotswap swap switch two looks presets key quick compare", page_effects },
			{ TR_MARK("Take a snapshot"), "snapshot screenshot picture capture photo print", page_effects },
			{ TR_MARK("Performance mode"), "shader tools faster optimise optimize compile", page_effects },
			{ TR_MARK("Reload and rescan effects"), "recompile rescan reload refresh new shaders fx", page_effects },
			{ TR_MARK("Snapshot key"), "snapshot screenshot key shortcut hotkey", page_keybinds },
			{ TR_MARK("Recovery shortcut"), "recovery backup menu key shortcut hotkey ctrl shift o", page_keybinds },
			{ TR_MARK("Look swap key"), "hotswap swap key shortcut hotkey", page_keybinds },
			{ TR_MARK("Find an effect"), "effects shader search filter", page_effects },
			{ TR_MARK("Look editor"), "edit tune sliders colour color settings effect values", page_editor },
			{ TR_MARK("Reset a setting"), "default undo revert effect", page_editor },
			{ TR_MARK("OptiMFG mode"), "frame generation mfg follow fixed dynamic fps", page_performance },
			{ TR_MARK("Frame generation multiplier"), "mfg 2x 3x 4x 5x 6x frames multiplier", page_performance },
			{ TR_MARK("Frame rate lock"), "fps lock limit cap frame rate refresh screen hz vsync 30 60 120 144 power", page_performance },
			{ TR_MARK("V-Sync"), "vsync v-sync vertical sync interval tearing tear gsync g-sync freesync vrr", page_performance },
			{ TR_MARK("Upscaling and DLSS"), "dlss fsr xess upscaler fusion quality", page_performance },
			{ TR_MARK("DLSS 5 neural rendering"), "neural nr dlss5 rtx", page_neural },
			{ TR_MARK("Best settings for this PC"), "benchmark best settings automatic auto performance fps measure test optimise optimize", page_performance },
			{ TR_MARK("Theme accent colour"), "theme colour color purple blue teal green amber rose accent", page_settings },
			{ TR_MARK("Menu opacity"), "transparent opacity see through background", page_settings },
			{ TR_MARK("Menu size"), "size bigger smaller resize width height", page_settings },
			{ TR_MARK("Menu scale"), "scale zoom text size bigger smaller 100% 200% auto dpi 4k", page_settings },
			{ TR_MARK("Start with neural rendering on"), "neural rendering nr dlss 5 start startup automatic launch on", page_settings },
			{ TR_MARK("Menu key"), "key shortcut hotkey insert open close keybinds", page_keybinds },
			{ TR_MARK("Status and graphics API"), "status api directx vulkan resolution version build health", page_settings },
			{ TR_MARK("FPS counter"), "fps counter frame rate frametime overlay", page_monitoring },
			{ TR_MARK("Hardware monitor"), "gpu cpu temperature temp usage clock ram memory vram monitor overlay", page_monitoring },
			{ TR_MARK("Glass cockpit fix"), "glass cockpit msfs flight simulator screens jitter glassfix", page_cockpit },
			{ TR_MARK("Save settings"), "save keep remember settings not saved boot restart", page_settings },
			{ TR_MARK("Credits and licences"), "about credits licence license version gravy", page_settings },
		};

		std::string lower(std::string text)
		{
			std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
			return text;
		}

		// printf into a string, for translated text with parts filled in.
		std::string format(const char *pattern, ...)
		{
			va_list args;
			va_start(args, pattern);
			va_list again;
			va_copy(again, args);
			const int length = std::vsnprintf(nullptr, 0, pattern, args);
			va_end(args);
			std::string text(length > 0 ? static_cast<size_t>(length) : 0, '\0');
			if (length > 0)
				std::vsnprintf(text.data(), text.size() + 1, pattern, again);
			va_end(again);
			return text;
		}

		bool matches(const SearchEntry &entry, const std::string &query)
		{
			// The English name and words, and the name in the menu's language.
			const std::string haystack = lower(std::string(entry.label) + " " + entry.words + " " + tr(entry.label));
			// Every word typed must appear somewhere.
			size_t start = 0;
			while (start < query.size())
			{
				const size_t end = query.find(' ', start);
				const std::string word = query.substr(start, end == std::string::npos ? std::string::npos : end - start);
				if (!word.empty() && haystack.find(word) == std::string::npos)
					return false;
				if (end == std::string::npos)
					break;
				start = end + 1;
			}
			return true;
		}

		// The trail above a page's title: the section it's listed under, as on the launcher.
		const char *trail_for(int page)
		{
			const char *section = TR_MARK("OptiShade");
			for (const NavEntry &entry : NAV)
			{
				if (entry.section)
					section = entry.section;
				if (entry.page == page)
					return section;
			}
			if (page == page_editor)
				return PAGES[page_effects].label;
			return TR_MARK("Your add-ons");
		}

		// Default size: taller than it is wide, so it sits beside the action.
		constexpr float DEFAULT_WIDTH = 54.0f;
		constexpr float DEFAULT_HEIGHT = 62.0f;
		// Below this width the page list shrinks to icons.
		constexpr float LABELS_FROM_WIDTH = 48.0f;
	}

	// AMD or Intel when that is the dedicated card: the launcher's word for it, as Fusion Engine's first card can be the
	// processor's own graphics. Empty with an NVIDIA card (also one put in since the install) or when it isn't known.
	static std::string other_card(Host &host)
	{
		if (Settings::card != "amd" && Settings::card != "intel")
			return std::string();
		if (const FusionLink *link = host.fusion(); link && link->get("card.maker") == "NVIDIA")
			return std::string();
		return Settings::card == "amd" ? "AMD" : "Intel";
	}

	void Menu::init(void *module)
	{
		settings.load(module);
		saved = settings;
		page = settings.lastPage;
		mfg.init(settings);
	}

	// The look in use goes to the front of the recent list (kept to eight).
	void Menu::remember_recent_look(Effects &effects)
	{
		if (!effects.available())
			return;
		const std::filesystem::path look = effects.current_look();
		if (look.empty() || look == lastSeenLook)
			return;
		lastSeenLook = look;
		auto &recent = settings.recentLooks;
		recent.erase(std::remove_if(recent.begin(), recent.end(), [&](const std::wstring &item) { return same_look(item, look); }), recent.end());
		recent.insert(recent.begin(), look.wstring());
		if (recent.size() > 8)
			recent.resize(8);
		settings.remember();
	}

	float Menu::auto_scale()
	{
		return std::clamp(ImGui::GetIO().DisplaySize.y / 1080.0f, 0.9f, 2.0f);
	}

	float Menu::ui_scale() const
	{
		return settings.uiScale > 0 ? static_cast<float>(settings.uiScale) / 100.0f : auto_scale();
	}

	void Menu::go_to(int target)
	{
		if (target < 0 || target >= page_count)
			return;
		page = target;
		settings.lastPage = target;
	}

	bool shortcut_pressed(Host &host, const MenuKey &key)
	{
		if (!key.assigned())
			return false;
		// A joystick or controller button: on its own, without Ctrl, Shift or Alt.
		if (joystick::is_button(key.vk))
			return joystick::pressed(key.vk);
		if (!host.key_pressed(key.vk))
			return false;
		return host.key_down(VK_CONTROL) == key.ctrl
			&& host.key_down(VK_SHIFT) == key.shift
			&& host.key_down(VK_MENU) == key.alt;
	}

	const char *shortcut_clash(const Menu &menu, const MenuKey &key, const MenuKey *ignore)
	{
		if (!key.assigned())
			return nullptr;
		const Settings &s = menu.settings;
		// Whole sentences, in the menu's language (they are the notice's words).
		if (&s.key != ignore && key == s.key) return tr("It's already the menu key. Pick another key.");
		if (&s.recoveryKey != ignore && key == s.recoveryKey) return tr("It's already the recovery key. Pick another key.");
		if (&s.snapshotKey != ignore && key == s.snapshotKey) return tr("It's already the snapshot key. Pick another key.");
		if (&s.swapKey != ignore && key == s.swapKey) return tr("It's already the look swap key. Pick another key.");
		if (&s.fpsKey != ignore && key == s.fpsKey) return tr("It's already the FPS counter key. Pick another key.");
		if (&s.fpsCycleKey != ignore && key == s.fpsCycleKey) return tr("It's already the monitor detail key. Pick another key.");
		if (&s.frameGenKey != ignore && key == s.frameGenKey) return tr("It's already the frame generation key. Pick another key.");
		if (&s.neuralKey != ignore && key == s.neuralKey) return tr("It's already the neural rendering key. Pick another key.");
		if (&s.navigationKey != ignore && key == s.navigationKey) return tr("It's already the menu navigation key. Pick another key.");
		return nullptr;
	}

	void Menu::handle_shortcuts(Host &host)
	{
		// Not while a shortcut is being set or a text box has the keyboard.
		if (capturingKey || (open && ImGui::GetIO().WantTextInput))
			return;
		// Nor while the key just picked for a shortcut is still down.
		if (heldAfterCapture)
		{
			if (joystick::is_button(heldAfterCapture) ? joystick::down(heldAfterCapture) : host.key_down(heldAfterCapture))
				return;
			heldAfterCapture = 0;
		}
		// Only a change a shortcut makes now: one that couldn't be saved before isn't tried again every frame.
		const bool unsavedBefore = settings_changed();
		if (shortcut_pressed(host, settings.key) || shortcut_pressed(host, settings.recoveryKey))
		{
			open = !open;
			shownPage = -1; // replay the page entrance when the menu opens
			if (!open)
				closed(host);
		}
		if (shortcut_pressed(host, settings.snapshotKey))
			snapshot.request(host.effects(), host.fusion());
		if (shortcut_pressed(host, settings.swapKey))
			swap_looks(*this, host.effects());
		if (shortcut_pressed(host, settings.fpsKey))
		{
			settings.fpsCounter = !settings.fpsCounter;
			toast::show(toast::Kind::info, settings.fpsCounter ? tr("FPS counter on") : tr("FPS counter off"));
		}
		if (shortcut_pressed(host, settings.fpsCycleKey))
		{
			static const char *levels[] = { TR_MARK("Hardware monitor off"), TR_MARK("Hardware monitor: simple"), TR_MARK("Hardware monitor: normal"), TR_MARK("Hardware monitor: advanced") };
			settings.hardwareMonitor = (settings.hardwareMonitor + 1) % 4;
			toast::show(toast::Kind::info, tr(levels[settings.hardwareMonitor]));
		}
		if (shortcut_pressed(host, settings.frameGenKey))
		{
			const MfgStatus &s = mfg.status();
			if (!s.installed)
				toast::show(toast::Kind::problem, tr("OptiMFG isn't installed in this game"));
			else if (s.compat)
				toast::show(toast::Kind::info, compat_multiplier(s, host.fusion()) ? format(tr("OptiMFG %ux (RTX 20/30)"), compat_multiplier(s, host.fusion())) : std::string(tr("OptiMFG follows the game (RTX 20/30)")), tr("Turn it on or off in the game's graphics settings. Change the multiplier on the Performance page."));
			else if (const FusionLink *link = host.fusion(); xess_route(link))
			{
				const bool on = !link->get_bool("fg.enabled");
				link->set("fg.enabled", on);
				toast::show(toast::Kind::info, on ? format(tr("OptiMFG on, %dx"), link->get_int("fg.multiplier", 2)) : std::string(tr("OptiMFG off")), on ? link->get("fg.problem") : std::string());
			}
			else
			{
				// Between following the game and the last fixed multiplier (2x the first time).
				const bool toFixed = s.requestedMode != MfgMode::fixed;
				const unsigned int multiplier = s.requestedMultiplier >= 2 ? s.requestedMultiplier : 2;
				if (mfg.request(toFixed ? MfgMode::fixed : MfgMode::follow, multiplier, s.dynamicTarget))
					toast::show(toast::Kind::info, toFixed ? format(tr("OptiMFG: fixed %ux"), multiplier) : std::string(tr("OptiMFG: following the game")));
				else
					toast::show(toast::Kind::problem, "OptiMFG", mfg.last_error());
			}
		}
		if (otherCard.empty() && shortcut_pressed(host, settings.neuralKey))
		{
			if (const FusionLink *link = host.fusion())
			{
				const bool on = !link->get_bool("nr.enabled");
				if (on && !link->get_bool("nr.fileFound"))
					toast::show(toast::Kind::problem, tr("Neural rendering needs its model. Add it in the launcher, under Components."));
				else
				{
					link->set("nr.enabled", on);
					toast::show(toast::Kind::info, on ? tr("Neural rendering on") : tr("Neural rendering off"));
				}
			}
			else
				toast::show(toast::Kind::problem, tr("Neural rendering needs Fusion Engine in this game"));
		}
		if (shortcut_pressed(host, settings.navigationKey))
		{
			settings.keyboardNavigation = !settings.keyboardNavigation;
			toast::show(toast::Kind::info, settings.keyboardNavigation ? tr("Keyboard and controller navigation on") : tr("Keyboard and controller navigation off"));
		}
		// A shortcut pressed with the menu closed is a choice like one made in the menu: it is kept for the next
		// start (players who only use the neural rendering key found it off again every time). With the menu open,
		// closing it keeps everything.
		if (!open && !unsavedBefore && settings_changed())
		{
			std::wstring why;
			if (settings.save(why))
				saved = settings;
			else
				menu_log("A shortcut's change couldn't be saved: OptiShadePrefs.ini isn't writable");
			if (const FusionLink *link = host.fusion())
				link->save();
		}
	}

	void Menu::capture_key(Host &host)
	{
		if (!capturingKey)
			return;
		if (host.key_pressed(VK_ESCAPE))
		{
			capturingKey = nullptr;
			return;
		}
		// Any key except mouse buttons and the modifiers on their own.
		for (unsigned int vk = 0x08; vk < 0xFF; ++vk)
		{
			if (vk == VK_ESCAPE || (vk >= VK_SHIFT && vk <= VK_MENU) || (vk >= VK_LSHIFT && vk <= VK_RMENU) || vk == VK_LWIN || vk == VK_RWIN)
				continue;
			if (!host.key_pressed(vk))
				continue;
			const MenuKey picked = { vk, host.key_down(VK_CONTROL), host.key_down(VK_SHIFT), host.key_down(VK_MENU) };
			heldAfterCapture = vk;
			if (const char *owner = shortcut_clash(*this, picked, capturingKey))
				toast::show(toast::Kind::problem, format(tr("%s is taken"), key_label(picked).c_str()), owner);
			else
			{
				*capturingKey = picked;
				if (capturingKey == &settings.key)
					settings.customMenuKey = true;
			}
			capturingKey = nullptr;
			return;
		}
		// Or a button on a joystick, throttle or controller.
		if (const unsigned int button = joystick::first_pressed())
		{
			const MenuKey picked = { button, false, false, false };
			heldAfterCapture = button;
			if (const char *owner = shortcut_clash(*this, picked, capturingKey))
				toast::show(toast::Kind::problem, format(tr("%s is taken"), key_label(picked).c_str()), owner);
			else
			{
				*capturingKey = picked;
				if (capturingKey == &settings.key)
					settings.customMenuKey = true;
			}
			capturingKey = nullptr;
		}
	}

	// The neural rendering feed effect runs first in the chain while neural rendering is on and
	// the game isn't using an upscaler of its own (Fusion Engine says which). Nothing to choose:
	// it follows the menu's neural rendering switch and the game's own anti-aliasing setting.
	static void keep_neural_feed(Menu &menu, Host &host)
	{
		static ULONGLONG checked = 0;
		static bool installed = false;
		const ULONGLONG now = GetTickCount64();
		if (now - checked < 1000)
			return;
		checked = now;
		std::error_code ec;
		installed = std::filesystem::exists(menu.settings.folder / L"OptiShadeNeuralFeed.addon64", ec);
		FusionLink *link = host.fusion();
		Effects &effects = host.effects();
		if (!installed || !link || !effects.available())
			return;
		const bool want = link->get_bool("nr.enabled") && link->get("nr.feedWanted") != "0";
		const std::vector<Technique> &list = effects.techniques();
		const auto feed = std::find_if(list.begin(), list.end(), [](const Technique &item) { return item.name == "DLSS5_Feed" || item.label == "DLSS 5 Feed"; });
		if (feed == list.end())
			return;
		if (feed->enabled != want)
			effects.set_technique(*feed, want);
		if (want && feed != list.begin())
		{
			std::vector<Technique> order;
			order.push_back(*feed);
			for (const Technique &item : list)
				if (&item != &*feed)
					order.push_back(item);
			effects.reorder(order);
		}
	}

	// Looks in HDR10 (OptiShade_HDR10.fx): its "in" step first (after the neural rendering feed, which takes the game's
	// HDR10 picture as it is), its "out" step last, both on. On SDR pictures both are empty, so they stay on everywhere.
	static void keep_hdr10_steps(Host &host)
	{
		static ULONGLONG checked = 0;
		const ULONGLONG now = GetTickCount64();
		if (now - checked < 1000)
			return;
		checked = now;
		Effects &effects = host.effects();
		if (!effects.available() || effects.effects_loading())
			return;
		const std::vector<Technique> &list = effects.techniques();
		const auto in = std::find_if(list.begin(), list.end(), [](const Technique &item) { return item.name == "OptiShade_HDR10_In"; });
		const auto out = std::find_if(list.begin(), list.end(), [](const Technique &item) { return item.name == "OptiShade_HDR10_Out"; });
		if (in == list.end() || out == list.end())
			return;
		if (!in->enabled)
			effects.set_technique(*in, true);
		if (!out->enabled)
			effects.set_technique(*out, true);
		const bool feedFirst = !list.empty() && (list.front().name == "DLSS5_Feed" || list.front().label == "DLSS 5 Feed");
		const size_t inAt = static_cast<size_t>(in - list.begin()), wantIn = feedFirst ? 1 : 0;
		if (inAt == wantIn && out == list.end() - 1)
			return;
		std::vector<Technique> order;
		if (feedFirst)
			order.push_back(list.front());
		order.push_back(*in);
		for (size_t i = feedFirst ? 1 : 0; i < list.size(); ++i)
			if (&list[i] != &*in && &list[i] != &*out)
				order.push_back(list[i]);
		order.push_back(*out);
		effects.reorder(order);
	}

	// "Start with neural rendering on" (Settings, or the launcher for every game): once per game start, a few seconds
	// after the menu first runs, neural rendering is switched on as its key would. Nothing happens when it is on
	// already, when its model is missing or when Fusion Engine isn't running in this game.
	static void start_neural(Menu &menu, Host &host)
	{
		static ULONGLONG first = 0;
		static bool done = false;
		if (done)
			return;
		const ULONGLONG now = GetTickCount64();
		if (first == 0)
		{
			first = now;
			// The last session lost the graphics card while neural rendering ran: Fusion Engine switched it off and
			// saved that (its log says so; the log of the session before is Fusion.1.log). Starting it again by
			// itself would go straight back into what failed, so this game's "Start with neural rendering on" goes
			// off too, said once. The player can turn it back on in Settings.
			if (menu.saved.neuralAtStart)
			{
				std::ifstream log(menu.settings.folder / L"Fusion.1.log");
				std::string line;
				bool lost = false;
				while (!lost && std::getline(log, line))
					lost = line.find("Neural rendering is off from now on: the GPU was lost") != std::string::npos;
				if (lost)
				{
					menu.settings.neuralAtStart = menu.saved.neuralAtStart = false;
					WritePrivateProfileStringW(L"Neural", L"StartOn", L"0", menu.settings.prefs.c_str());
					menu_log("Start with neural rendering on: off for this game, the graphics card was lost last time with neural rendering on");
					menu.notice(toast::Kind::warning, tr("Neural rendering didn't start by itself"), tr("Your graphics card stopped responding last time while it ran. Turn it on in the menu when you're ready; Start with neural rendering on is in Settings."));
				}
			}
		}
		if (!menu.saved.neuralAtStart || Settings::neuralUnavailable)
		{
			done = true;
			return;
		}
		if (now - first < 3000)
			return;
		const FusionLink *link = host.fusion();
		// Fusion Engine can come up a little after the menu; give it until 30 s.
		if (!link)
		{
			if (now - first > 30000)
			{
				done = true;
				menu_log("Start with neural rendering on: Fusion Engine isn't running in this game, so it stays off");
			}
			return;
		}
		done = true;
		if (link->get_bool("nr.enabled"))
			return;
		if (!link->get_bool("nr.fileFound"))
		{
			menu_log("Start with neural rendering on: the neural rendering model isn't there, so it stays off");
			return;
		}
		link->set("nr.enabled", true);
		menu_log("Start with neural rendering on: neural rendering switched on");
		menu.notice(toast::Kind::info, tr("Neural rendering on"));
	}

	// The frame rate limit (Performance): just under the screen's refresh rate ("Match my screen", so frame generation
	// never makes frames the screen can't show and the card isn't working for nothing), or a fixed number. Kept for
	// this session only in Fusion Engine and set again at each start; a lower limit of the player's own in Fusion
	// Engine's settings stays. Checked every few seconds (the screen can change), and what it did is logged once.
	static void keep_screen_cap(Menu &menu, Host &host)
	{
		static ULONGLONG checked = 0, appliedAt = 0;
		static int applied = 0;
		static bool told = false;
		const ULONGLONG now = GetTickCount64();
		if (now - checked < 3000)
			return;
		checked = now;
		const FusionLink *link = host.fusion();
		if (!link || link->get("fl.limit").empty())
			return;
		int target = 0;
		if (menu.settings.screenCap)
		{
			if (const int rate = monitor::screen_rate(); rate >= 30)
				target = static_cast<int>(rate * 0.97f);
		}
		else if (menu.settings.fpsLock > 0)
		{
			// A fixed lock is the game's own frame rate. Fusion Engine's limit counts every frame shown, the generated
			// ones too, so with frame generation it is the lock times the frames shown for each game frame: a 40 FPS
			// lock with 4x was 10 game frames a second.
			const int shown = std::clamp(link->shown_per_game_frame(), 1, 8);
			target = menu.settings.fpsLock * shown;
		}
		if (const float own = link->get_float("fl.own"); target > 0 && own > 0.0f && own < static_cast<float>(target))
			target = 0;
		if (target != applied)
		{
			link->set("fl.screen", target);
			applied = target;
			appliedAt = now;
			told = false;
			menu_log(target > 0 ? format("Frame rate limit: %d frames shown a second (%s, %d shown for each game frame, screen %d Hz)", target, menu.settings.screenCap ? "matching the screen" : "fixed game frame rate", link->shown_per_game_frame(), monitor::screen_rate()).c_str() : "Frame rate limit: the player's own again");
		}
		// Ten seconds on: what the screen gets, for the logs (whether the limit counts frames shown or game frames
		// depends on the game's frame generation).
		if (applied > 0 && !told && now - appliedAt > 10000)
		{
			told = true;
			menu_log(format("Frame rate limit %d: %.0f FPS counted, %d shown for each game frame", applied, monitor::readings().fps, link->shown_per_game_frame()).c_str());
		}
	}

	// The game past the graphics memory Windows lets it have, for 20 seconds, and nothing OptiShade can give back (neural
	// rendering off, or the memory guard has given all it can): in the log, and when it is clearly over also said, once a
	// session (memory_watch.h), as Windows then moves textures into the
	// computer's memory and the game stutters or loses textures (white liveries, blurry ground).
	static void watch_memory(Menu &menu, Host &host)
	{
		static ULONGLONG lastLook = 0;
		static memwatch::Watch watch;
		const ULONGLONG now = GetTickCount64();
		if (now - lastLook < 1000)
			return;
		lastLook = now;
		const FusionLink *link = host.fusion();
		if (!link)
			return;
		const int used = link->get_int("nr.memUsed", -1), budget = link->get_int("nr.memBudget", -1);
		const bool guarding = link->get_bool("nr.enabled") && link->get_bool("nr.memGuard") && !link->get_bool("nr.memSpent");
		static bool firstSaid = false;
		if (!firstSaid && used > 0 && budget > 0)
		{
			firstSaid = true;
			menu_log(format("Graphics memory, first reading: %d MB of the %d MB Windows lets the game have", used, budget).c_str());
		}
		// Every five minutes, so a slow climb over a long session shows in the log (and the Troubleshooter can see it).
		static ULONGLONG lastLogged = 0, firstAt = 0;
		static int firstUsed = 0;
		if (used > 0 && budget > 0 && (lastLogged == 0 || now - lastLogged >= 300000))
		{
			if (firstUsed == 0)
			{
				firstUsed = used;
				firstAt = now;
			}
			lastLogged = now;
			menu_log(format("Graphics memory over time: %d MB (%+d MB since the first), budget %d MB, neural rendering %s, %llu min in", used, used - firstUsed, budget,
				link->get_bool("nr.enabled") ? "on" : "off", static_cast<unsigned long long>((now - firstAt) / 60000)).c_str());
		}
		const memwatch::Result due = watch.look(used, budget, guarding, now);
		if (due.log)
			menu_log(format("Graphics memory: the game has %d MB of the %d MB Windows lets it have", used, budget).c_str());
		if (due.tell)
			menu.notice(toast::Kind::problem, tr("The game is using more graphics memory than it has"),
				format(tr("%d MB of %d MB. If it stutters or textures look blurry, lower the game's texture detail."), used, budget));
	}

	// OptiShade's XeSS frame generation on top of the game's own (FSR frame generation on an AMD card, say): at least
	// twice the frames OptiShade makes reach the screen for 5 seconds. Two at once stutter and lose frames, so OptiShade's
	// steps aside for this session and says so; the game's own keeps running. Turned on again in the menu, it stays on.
	static void watch_two_frame_generations(Menu &menu, Host &host)
	{
		static ULONGLONG lastLook = 0, since = 0;
		static bool done = false;
		const ULONGLONG now = GetTickCount64();
		if (done || now - lastLook < 500)
			return;
		lastLook = now;
		const FusionLink *link = host.fusion();
		if (!link || link->get("fg.route") != "xefg" || !link->get_bool("fg.enabled") || !link->get_bool("fg.active"))
		{
			since = 0;
			return;
		}
		const int running = std::max(2, link->get_int("fg.running", 2));
		if (link->get_int("fg.shown", 0) < running * 2)
		{
			since = 0;
			return;
		}
		if (since == 0)
			since = now;
		if (now - since < 5000)
			return;
		done = true;
		link->set("fg.enabled", false);
		menu_log(format("Frame generation: the game's own is on as well (%d frames shown for each game frame, OptiMFG makes %d): OptiMFG turned off for this session", link->get_int("fg.shown", 0), running).c_str());
		menu.notice(toast::Kind::info, tr("OptiMFG turned off"),
			tr("The game's own frame generation is on, and two at once stutter. To use OptiMFG instead, turn frame generation off in the game's graphics settings, then turn OptiMFG on again on the Performance page."));
	}

	// Lowers the frame generation multiplier by itself, only with the player's switch on (see mfg_guard.h): one change,
	// after 10 steady seconds of too few real frames or of more frames than the screen shows, at most once a session.
	static void guard_multiplier(Menu &menu, Host &host)
	{
		static ULONGLONG lastLook = 0;
		static mfgguard::Watch watch;
		static bool wasOn = false;
		const ULONGLONG now = GetTickCount64();
		if (now - lastLook < 500)
			return;
		lastLook = now;
		const bool wanted = menu.settings.mfgAdjust;
		if (wanted != wasOn)
		{
			wasOn = wanted;
			menu_log(wanted ? "Adjust OptiMFG automatically: on" : "Adjust OptiMFG automatically: off");
		}
		const FusionLink *link = host.fusion();
		MfgFrames frames;
		// Not while a test or Best settings changes the multiplier itself.
		if (!wanted || perftest::running() || bench::running() || !mfg_frames(menu, link, frames))
			frames = {};
		const int screen = monitor::screen_rate();
		const int enough = static_cast<int>(monitor::enough_frames(frames.shownFps, static_cast<unsigned int>(frames.multiplier), screen));
		const int target = watch.look(wanted, frames.followsGame, frames.multiplier, frames.gameFps, frames.shownFps, enough, now);
		if (target == 0)
			return;
		const bool few = mfgguard::choose(frames.multiplier, frames.gameFps, frames.shownFps) != 0;
		if (frames.engine)
		{
			// Kept, as OptiMFG keeps its own. Other changes the player hasn't saved stay theirs to save.
			const bool unsaved = FusionLink::unsaved();
			link->set("fg.multiplier", target);
			if (!unsaved && !menu.open)
				link->save();
		}
		else
			menu.mfg.request(MfgMode::fixed, static_cast<unsigned int>(target), menu.mfg.status().dynamicTarget);
		menu_log(format("Adjust OptiMFG automatically: %dx with %.0f real frames a second (%.0f shown, screen %d Hz) is %s: set to %dx", frames.multiplier, frames.gameFps, frames.shownFps, screen, few ? "too few real frames" : "more than the screen shows", target).c_str());
		menu.notice(toast::Kind::info, format(tr("Frame generation set to %dx"), target).c_str(), few
			? format(tr("The game made only %.0f real frames a second at %dx, so motion felt slow and delayed. %dx leaves more real frames. You can pick another on the Performance page."), frames.gameFps, frames.multiplier, target).c_str()
			: format(tr("%dx made more frames than your screen can show. %dx fills it with less heat. You can pick another on the Performance page."), frames.multiplier, target).c_str());
	}

	// Once each time the game starts, a minute in: is there a newer OptiShade, or are this game's files older than the
	// launcher's? Told once for each version; Home keeps saying it until it's done.
	static void watch_updates(Menu &menu)
	{
		static const ULONGLONG first = GetTickCount64();
		static bool asked = false;
		if (!asked && GetTickCount64() - first >= updates::WAIT_MS)
		{
			asked = true;
			wchar_t game[40] = {};
			GetPrivateProfileStringW(L"Install", L"Game", L"", game, static_cast<DWORD>(std::size(game)), menu.settings.ini.c_str());
			updates::start(game);
		}
		if (!updates::finished(menu.updateFound))
			return;
		const updates::State &found = menu.updateFound;
		if (!found.latest.empty())
			menu_log(("OptiShade " + found.latest + " is available (this one is " + found.launcher + ")").c_str());
		if (found.behind)
			menu_log(("This game has older OptiShade files than the launcher (" + found.launcher + ")").c_str());
		const std::wstring prefs = menu.settings.prefs.wstring();
		const auto told = [&](const wchar_t *key) {
			wchar_t text[32] = {};
			GetPrivateProfileStringW(L"Updates", key, L"", text, static_cast<DWORD>(std::size(text)), prefs.c_str());
			std::string out;
			for (const wchar_t *c = text; *c; ++c)
				out += *c < 128 ? static_cast<char>(*c) : '?';
			return out;
		};
		const updates::Notice due = updates::due(found, told(L"Told"), told(L"ToldFiles"));
		// With notices off it isn't told, so it isn't counted as told either.
		if (due == updates::Notice::none || !menu.settings.ownNotices)
			return;
		const std::string &version = due == updates::Notice::update ? found.latest : found.launcher;
		WritePrivateProfileStringW(L"Updates", due == updates::Notice::update ? L"Told" : L"ToldFiles", std::wstring(version.begin(), version.end()).c_str(), prefs.c_str());
		if (due == updates::Notice::update)
			menu.notice(toast::Kind::info, format(tr("OptiShade %s is available"), found.latest.c_str()), tr("Open OptiShade after you play to update."));
		else
			menu.notice(toast::Kind::info, tr("This game still has older OptiShade files"), tr("After you play, press Update for this game in OptiShade's Library."));
	}

	bool Menu::update(Host &host)
	{
		const bool wasOpen = open;
		otherCard = other_card(host);
		if (!otherCard.empty() && page == page_neural)
			page = page_home;
		start_neural(*this, host);
		bench::update(*this, host);
		perftest::update(*this, host);
		keep_screen_cap(*this, host);
		keep_neural_feed(*this, host);
		keep_hdr10_steps(host);
		watch_memory(*this, host);
		watch_updates(*this);
		{
			// Other programs that change how the game runs (AutoFPS, GlassOut...), for the log when they change.
			static std::string said = "-";
			static ULONGLONG first = GetTickCount64();
			if (GetTickCount64() - first > 10000)
				if (const std::string now = companions::names(); now != said)
				{
					said = now;
					menu_log(now.empty() ? "Other programs beside the game: none OptiShade knows" : ("Other programs beside the game: " + now).c_str());
				}
		}
		watch_two_frame_generations(*this, host);
		guard_multiplier(*this, host);
		{
			// Joystick buttons are only asked for while a shortcut uses one, or one is being picked.
			const Settings &k = settings;
			bool buttons = capturingKey != nullptr;
			for (const MenuKey *key : { &k.key, &k.recoveryKey, &k.snapshotKey, &k.swapKey, &k.fpsKey, &k.fpsCycleKey, &k.frameGenKey, &k.neuralKey, &k.navigationKey })
				buttons |= joystick::is_button(key->vk);
			joystick::poll(buttons);
		}
		capture_key(host);
		handle_shortcuts(host);
		snapshot.update(host.effects(), host.fusion());
		failures.update(*this, host.effects());
		// The menu draws once for each game frame where Fusion Engine makes the generated ones, so the counter read the same
		// at 2x and 6x. NVIDIA's own count of what was shown, never what was asked for.
		monitor::frames_shown(host.fusion() && (settings.fpsCounter || open) ? host.fusion()->get_float("fg.presented") : 0.0f);
		monitor::tick(settings);
		remember_recent_look(host.effects());
		check_look_saved();
		return open != wasOpen;
	}

	void Menu::draw_window(Host &host)
	{
		// Hidden while a snapshot is taken, so the menu is never in the picture.
		if (!open || snapshot.busy())
			return;
		// While the menu is open the game doesn't receive mouse or keyboard input.
		host.block_input();
		ImGui::GetIO().MouseDrawCursor = true;
		if (settings.keyboardNavigation)
			ImGui::GetIO().ConfigFlags |= ImGuiConfigFlags_NavEnableKeyboard | ImGuiConfigFlags_NavEnableGamepad;
		else
			ImGui::GetIO().ConfigFlags &= ~(ImGuiConfigFlags_NavEnableKeyboard | ImGuiConfigFlags_NavEnableGamepad);
		draw(host);
	}

	void Menu::startup_notice(const char *heading, std::vector<splash::Line> lines)
	{
		if (!settings.startupNotice)
			return;
		// The callers' words (marked with TR_MARK where they're written) in the menu's language; names such as the
		// graphics API have no translation and stay as they are.
		for (splash::Line &line : lines)
		{
			line.label = tr(line.label.c_str());
			line.value = tr(line.value.c_str());
		}
		const MfgStatus &status = mfg.status();
		if (status.compat)
			lines.push_back({ tr("Frame generation"), tr("Installed (RTX 20/30 package)"), true });
		else if (status.installed)
			lines.push_back({ "OptiMFG", status.fresh ? tr("Ready") : tr("Installed"), status.fresh });
		splash::show(tr(heading), std::move(lines), format(tr("Press %s to open the OptiShade menu"), key_label(settings.key).c_str()));
	}

	void Menu::draw_overlay()
	{
		const float scale = ui_scale();
		ImGui::PushFont(uiFont, BASE_FONT_SIZE * scale);
		ui::set_palette(palette(settings.accent, settings.opacity));
		monitor::draw_overlay(settings, open);
		if (!open)
		{
			splash::draw();
			bench::draw_progress();
			perftest::draw_progress();
		}
		toast::draw();
		ImGui::PopFont();
	}

	void Menu::draw(Host &host)
	{
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		const float scale = ui_scale();
		const Palette colors = palette(settings.accent, settings.opacity);
		ui::set_palette(colors);

		ImGui::PushFont(uiFont, BASE_FONT_SIZE * scale);
		const float u = ImGui::GetFontSize();
		ThemeScope theme(colors, u);

		// Use the size the user chose last time, otherwise a tall default.
		const float width = (settings.windowWidth > 0.0f ? settings.windowWidth : DEFAULT_WIDTH) * u;
		const float height = (settings.windowHeight > 0.0f ? settings.windowHeight : DEFAULT_HEIGHT) * u;
		ImGui::SetNextWindowSize(ImVec2(std::min(width, display.x * 0.95f), std::min(height, display.y * 0.92f)), resetSize ? ImGuiCond_Always : ImGuiCond_FirstUseEver);
		// A new size is put back in the middle, so no part of it ends up off the screen.
		const ImGuiCond place = resetSize ? ImGuiCond_Always : ImGuiCond_FirstUseEver;
		resetSize = false;
		ImGui::SetNextWindowPos(ImVec2(display.x * 0.5f, display.y * 0.5f), place, ImVec2(0.5f, 0.5f));
		ImGui::SetNextWindowSizeConstraints(ImVec2(std::min(u * 30.0f, display.x), std::min(u * 30.0f, display.y)), display);

		bool visible = true;
		if (ImGui::Begin("OptiShade###OptiShadeMenu", &visible, ImGuiWindowFlags_NoTitleBar | ImGuiWindowFlags_NoCollapse | ImGuiWindowFlags_NoScrollbar | ImGuiWindowFlags_NoScrollWithMouse))
		{
			panels::menu(ImGui::GetWindowPos(), ImGui::GetWindowSize()); // for the headset's panel
			// The size the user drags it to, or that it keeps when they pick another scale. Not when the
			// game window is minimised or closing: the menu shrinks with it then.
			const ImVec2 size = ImGui::GetWindowSize();
			static ImVec2 lastSize {};
			static int lastScale = settings.uiScale;
			const bool dragged = lastSize.x > 0.0f && (size.x != lastSize.x || size.y != lastSize.y) && ImGui::IsMouseDown(ImGuiMouseButton_Left);
			const bool rescaled = lastScale != settings.uiScale && settings.windowWidth > 0.0f;
			if ((dragged || rescaled) && display.x >= u * 30.0f && display.y >= u * 30.0f && size.x >= u * 29.0f && size.y >= u * 29.0f)
			{
				settings.windowWidth = size.x / u;
				settings.windowHeight = size.y / u;
			}
			// The default size follows the scale straight away, as it does at the next start.
			if (lastScale != settings.uiScale && settings.windowWidth <= 0.0f)
				resetSize = true;
			lastSize = size;
			lastScale = settings.uiScale;

			draw_header(host);

			const float footer = u * 3.2f;
			draw_sidebar(footer);
			ImGui::SameLine(0, u * 0.8f);

			// Pages fade and slide in when you switch to them.
			const bool searching = settingSearch[0] != '\0';
			const int shown = searching ? -2 : page;
			if (shownPage != shown)
			{
				shownPage = shown;
				pageFade = 0.0f;
			}
			pageFade = std::min(1.0f, pageFade + ui::frame_delta() / 0.2f);
			const float eased = 1.0f - (1.0f - pageFade) * (1.0f - pageFade);

			ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(u * 0.2f, u * 0.2f));
			ImGui::BeginChild("##page", ImVec2(0, -footer), ImGuiChildFlags_AlwaysUseWindowPadding);
			ImGui::PushStyleVar(ImGuiStyleVar_Alpha, 0.15f + 0.85f * eased);
			ImGui::SetCursorPosY(ImGui::GetCursorPosY() + (1.0f - eased) * u * 0.8f);
			ui::set_trail(searching ? tr("OptiShade") : tr(trail_for(page)));
			if (searching)
				draw_search_results();
			else switch (page)
			{
			case page_home: draw_home(*this, host); break;
			case page_effects: draw_effects(*this, host); break;
			case page_editor: draw_editor(*this, host); break;
			case page_performance: draw_performance(*this, host); break;
			case page_neural: draw_neural(*this, host); break;
			case page_monitoring: draw_monitoring(*this, host); break;
			case page_cockpit: draw_cockpit(*this, host); break;
			case page_keybinds: draw_keybinds(*this, host); break;
			default: draw_settings(*this, host); break;
			}
			ui::set_trail(nullptr);
			ImGui::PopStyleVar();
			ImGui::EndChild();
			ImGui::PopStyleVar();

			draw_footer(host);
			draw_look_prompt(*this, host.effects());
		}
		ImGui::End();
		ImGui::PopFont();

		if (!visible)
		{
			open = false;
			closed(host);
		}
	}

	void Menu::draw_header(Host &host)
	{
		const Palette &c = ui::colors();
		const float u = ImGui::GetFontSize();
		const float right = ImGui::GetWindowWidth() - ImGui::GetStyle().WindowPadding.x;
		const float top = ImGui::GetCursorPosY();

		ui::brand(u * 1.85f);
		ImGui::SameLine(0, u * 0.5f);
		ImGui::SetCursorPosY(top + u * 0.75f);
		ImGui::TextColored(c.faint, "1.0");

		// The Look editor button lives on the Image effects page; the header keeps Close only.
		const float closeWidth = std::max(u * 4.4f, ui::strong_width(u, tr("Close")) + u * 1.6f);
		ImGui::SameLine(right - closeWidth);
		ImGui::SetCursorPosY(top + u * 0.1f);
		if (ui::button(tr("Close"), ImVec2(closeWidth, u * 2.0f)))
		{
			open = false;
			closed(host);
		}

		// The launcher's tagline under the wordmark, in sentence case like its other labels.
		ui::eyebrow_label(tr("Your game, your way"), c.accentLight);
		ImGui::Dummy(ImVec2(1.0f, u * 0.1f));

		// Find a setting: always at the top, full width.
		const ImVec2 at = ImGui::GetCursorScreenPos();
		ImGui::SetNextItemWidth(-1.0f);
		ImGui::PushStyleVar(ImGuiStyleVar_FramePadding, ImVec2(u * 2.1f, u * 0.55f));
		ImGui::InputTextWithHint("##find", tr("Find a setting"), settingSearch, sizeof(settingSearch));
		ImGui::PopStyleVar();
		ui::icon(ImGui::GetWindowDrawList(), ImVec2(at.x + u * 1.0f, at.y + ImGui::GetItemRectSize().y * 0.5f), u * 0.45f, ui::Icon::search, ImGui::ColorConvertFloat4ToU32(c.muted));
		ImGui::Dummy(ImVec2(1.0f, u * 0.2f));
	}

	void Menu::draw_search_results()
	{
		ui::page_title(tr("Find a setting"), tr("Pick a result to go straight to it."));
		const std::string query = lower(settingSearch);
		int found = 0;
		ui::card("##results", tr("Results"), nullptr, [&] {
			for (const SearchEntry &entry : SEARCH)
			{
				if (!matches(entry, query))
					continue;
				// Neural rendering's settings aren't there on AMD and Intel cards.
				if (!otherCard.empty() && (entry.page == page_neural || std::strcmp(entry.label, "Start with neural rendering on") == 0))
					continue;
				++found;
				ImGui::PushID(entry.label);
				if (ui::nav_item(tr(entry.label), PAGES[entry.page].icon, false, ImGui::GetFontSize() * 2.4f))
				{
					go_to(entry.page);
					settingSearch[0] = '\0';
				}
				ImGui::PopID();
			}
			if (found == 0)
				ui::note(tr("No settings match. Try another word, like \"look\", \"mfg\" or \"colour\"."));
		});
	}

	void Menu::draw_sidebar(float footer)
	{
		const Palette &c = ui::colors();
		const float u = ImGui::GetFontSize();
		const bool labels = ImGui::GetWindowWidth() >= u * LABELS_FROM_WIDTH;
		// As wide as its longest page name needs (names are longer in some languages), up to just over a third of the menu.
		float longest = 0.0f;
		for (const NavEntry &entry : NAV)
		{
			const char *name = tr(PAGES[entry.page].label);
			longest = std::max({ longest, ui::strong_width(u, name), ImGui::CalcTextSize(name).x });
		}
		const float avail = ImGui::GetContentRegionAvail().x;
		const float base = std::min(u * 13.0f, avail * 0.3f); // as before: narrower in a narrow menu
		const float width = labels ? std::min(std::max(base, longest + u * 3.9f), std::max(base, avail * 0.36f)) : u * 4.0f;

		// The launcher's rail: near-black, leaf-cornered, no border.
		{
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const float tall = ImGui::GetContentRegionAvail().y - footer;
			ui::leaf(ImGui::GetWindowDrawList(), at, ImVec2(at.x + width, at.y + tall), ImGui::GetColorU32(c.sidebar), u * 1.2f);
		}
		ImGui::PushStyleColor(ImGuiCol_ChildBg, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(u * 0.5f, u * 0.6f));
		ImGui::PushStyleVar(ImGuiStyleVar_ChildRounding, u * 0.9f);
		ImGui::BeginChild("##navigation", ImVec2(width, -footer), ImGuiChildFlags_AlwaysUseWindowPadding, ImGuiWindowFlags_NoScrollbar);
		const bool searching = settingSearch[0] != '\0';
		const float labelsWidth = ImGui::GetContentRegionAvail().x;
		for (const NavEntry &entry : NAV)
		{
			if (entry.page == page_neural && !otherCard.empty())
				continue;
			if (entry.section && labelsWidth >= u * 6.0f)
			{
				if (entry.page != page_home)
					ImGui::Dummy(ImVec2(1.0f, u * 0.35f));
				ImGui::SetCursorPosX(ImGui::GetCursorPosX() + u * 0.5f);
				ui::eyebrow_label(tr(entry.section), c.faint);
			}
			const int i = entry.page;
			// The Look editor belongs to Image effects.
			const bool current = page == i || (i == page_effects && page == page_editor);
			ImGui::PushID(i);
			const bool went = ui::nav_item(tr(PAGES[i].label), PAGES[i].icon, !searching && current, u * 2.5f);
			// An effect failed to compile: the page says which.
			if (i == page_effects && failures.any())
			{
				const ImVec2 least = ImGui::GetItemRectMin(), most = ImGui::GetItemRectMax();
				ImGui::GetWindowDrawList()->AddCircleFilled(ImVec2(most.x - u * 0.8f, (least.y + most.y) * 0.5f), u * 0.25f, ImGui::GetColorU32(ui::colors().warn));
			}
			if (went)
			{
				settingSearch[0] = '\0';
				go_to(i);
			}
			ImGui::PopID();
		}

		// Your add-ons: whatever room is left, scrolling on its own so the pages above stay put.
		std::vector<int> addons;
		for (const AddonEntry &addon : ADDONS)
			if (addon.installed(settings))
				addons.push_back(addon.page);
		if (!addons.empty())
		{
			ImGui::Dummy(ImVec2(1.0f, u * 0.35f));
			if (labelsWidth >= u * 6.0f)
			{
				ImGui::SetCursorPosX(ImGui::GetCursorPosX() + u * 0.5f);
				char heading[48];
				std::snprintf(heading, sizeof(heading), addons.size() > 1 ? tr("Your add-ons (%zu)") : tr("Your add-ons"), addons.size());
				ui::eyebrow_label(heading, c.faint);
				if (addons.size() >= ADDON_SEARCH_FROM)
				{
					ImGui::SetNextItemWidth(-1.0f);
					ImGui::InputTextWithHint("##addonsearch", tr("Find an add-on"), addonSearch, sizeof(addonSearch));
				}
			}
			const std::string query = lower(addonSearch);
			// At least two rows tall, so it's clear the list scrolls when it's long.
			const float rows = std::max(ImGui::GetContentRegionAvail().y, u * 2.6f * 2.0f);
			ImGui::PushStyleVar(ImGuiStyleVar_ScrollbarSize, u * 0.4f);
			ImGui::BeginChild("##addons", ImVec2(0, rows), ImGuiChildFlags_None);
			for (const int i : addons)
			{
				if (!query.empty() && lower(tr(PAGES[i].label)).find(query) == std::string::npos)
					continue;
				ImGui::PushID(i);
				if (ui::nav_item(tr(PAGES[i].label), PAGES[i].icon, !searching && page == i, u * 2.5f))
				{
					settingSearch[0] = '\0';
					go_to(i);
				}
				ImGui::PopID();
				// Keep the open add-on in view when the list is long.
				if (page == i && ImGui::IsWindowAppearing())
					ImGui::SetScrollHereY();
			}
			ImGui::EndChild();
			ImGui::PopStyleVar();
		}
		ImGui::EndChild();
		ImGui::PopStyleVar(2);
		ImGui::PopStyleColor();
	}

	void Menu::draw_footer(Host &host)
	{
		const Palette &c = ui::colors();
		const float u = ImGui::GetFontSize();
		const float right = ImGui::GetWindowWidth() - ImGui::GetStyle().WindowPadding.x;
		const bool roomy = ImGui::GetWindowWidth() >= u * 46.0f;

		ImGui::Dummy(ImVec2(1.0f, u * 0.2f));
		ui::keycap(key_label(settings.key).c_str());
		ImGui::SameLine();
		ImGui::AlignTextToFramePadding();
		if (roomy)
		{
			ImGui::TextColored(c.muted, "%s", tr("open / close"));
			ImGui::SameLine(0, u * 1.2f);
			ImGui::AlignTextToFramePadding();
		}
		// A look is saved on the look pages only; everywhere else it is the settings. What isn't
		// saved is named on every page.
		const bool lookPage = host.effects().available() && (page == page_effects || page == page_editor) && settingSearch[0] == '\0';
		const bool look = host.effects().available() && lookChanged;
		const bool changed = settings_changed();
		const char *state = look && changed ? tr("Look and settings not saved") : look ? tr("Look not saved") : changed ? tr("Settings not saved") : lookPage ? tr("Look saved") : tr("Settings saved");
		ImVec4 ink = look || changed ? c.warn : c.success;
		if (look || changed)
		{
			// A slow pulse, so it is noticed without getting in the way.
			ink.w *= 0.86f + 0.14f * std::sin(static_cast<float>(ImGui::GetTime()) * 3.2f);
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const float radius = u * 0.24f;
			ImGui::GetWindowDrawList()->AddCircleFilled(ImVec2(at.x + radius, at.y + ImGui::GetFrameHeight() * 0.5f), radius, ImGui::ColorConvertFloat4ToU32(ink));
			ImGui::Dummy(ImVec2(radius * 2.0f, 1.0f));
			ImGui::SameLine(0, u * 0.45f);
			ImGui::AlignTextToFramePadding();
		}
		// On a look page the settings get their button only while there is something to save. Each button is as wide as
		// its words need (they are longer in some languages).
		const bool settingsButton = !lookPage || changed;
		const float gap = ImGui::GetStyle().ItemSpacing.x;
		const float pad = u * 1.6f;
		const float revertWidth = std::max(u * 4.8f, ui::strong_width(u, tr("Revert")) + pad);
		const float settingsWidth = std::max(u * 8.4f, ui::strong_width(u, tr("Save settings")) + pad);
		const float lookWidth = std::max(u * 7.6f, ui::strong_width(u, tr("Save look")) + pad);
		const float buttons = revertWidth + (settingsButton ? settingsWidth + gap : 0.0f) + (lookPage ? lookWidth + gap : 0.0f);
		// Where the words don't fit beside the buttons, the dot says it and the words show when pointed at.
		if (ImGui::GetCursorPosX() + ImGui::CalcTextSize(state).x + gap <= right - buttons)
			ImGui::TextColored(ink, "%s", state);
		else
		{
			ImGui::Dummy(ImVec2(1.0f, ImGui::GetFrameHeight()));
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", state);
		}
		ImGui::SameLine();
		ImGui::SetCursorPosX(std::max(ImGui::GetCursorPosX(), right - buttons));
		const bool revertLook = lookPage && look;
		ImGui::BeginDisabled(!revertLook && !changed);
		if (ui::button(tr("Revert"), ImVec2(revertWidth, u * 1.9f)))
		{
			if (revertLook)
			{
				host.effects().revert_look();
				lookChanged = false;
			}
			else
				revert_settings(host);
		}
		ImGui::EndDisabled();
		if (settingsButton)
		{
			ImGui::SameLine();
			if (ui::primary_button(tr("Save settings"), ImVec2(settingsWidth, u * 1.9f), changed, true))
				save_settings(host);
		}
		if (lookPage)
		{
			ImGui::SameLine();
			if (ui::primary_button(tr("Save look"), ImVec2(lookWidth, u * 1.9f), lookChanged, true))
				save_look(host.effects());
		}
		// Ctrl+S saves what the button on this page saves.
		if (ImGui::IsWindowFocused(ImGuiFocusedFlags_RootAndChildWindows) && !ImGui::GetIO().WantTextInput && ImGui::IsKeyChordPressed(ImGuiMod_Ctrl | ImGuiKey_S))
		{
			if (lookPage && lookChanged)
				save_look(host.effects());
			else if (changed)
				save_settings(host);
		}
	}

	bool Menu::settings_changed() const
	{
		return !settings.same_choices(saved) || FusionLink::unsaved();
	}

	void Menu::save_settings(Host &host)
	{
		std::wstring why;
		if (!settings.save(why))
		{
			// The log in English, the notice in the menu's language.
			const char *pattern = TR_MARK("OptiShadePrefs.ini couldn't be written: %s. Check that the game's OptiShade folder isn't read-only.");
			const std::string reason = std::filesystem::path(why).u8string();
			menu_log(("Save settings failed: " + format(pattern, reason.c_str())).c_str());
			toast::show(toast::Kind::problem, tr("Settings not saved"), format(tr(pattern), reason.c_str()));
			return;
		}
		saved = settings;
		if (const FusionLink *link = host.fusion())
			link->save();
		menu_log("Save settings: written");
		toast::show(toast::Kind::success, tr("Settings saved"), tr("They'll load every time you start this game."));
	}

	void Menu::save_look(Effects &effects)
	{
		std::error_code ec;
		savingLook = effects.current_look();
		savingLookWas = savingLook.empty() ? std::filesystem::file_time_type {} : std::filesystem::last_write_time(savingLook, ec);
		savingLookAt = GetTickCount64();
		effects.save_look();
		lookChanged = false;
		menu_log(("Save look: asked for " + savingLook.filename().u8string()).c_str());
	}

	// The effects runtime writes the look a moment later, on its own thread: the menu looks for the new file.
	void Menu::check_look_saved()
	{
		if (!savingLookAt)
			return;
		std::error_code ec;
		const auto now = savingLook.empty() ? std::filesystem::file_time_type {} : std::filesystem::last_write_time(savingLook, ec);
		if (!ec && !savingLook.empty() && now != savingLookWas)
		{
			savingLookAt = 0;
			menu_log("Save look: written");
			toast::show(toast::Kind::success, tr("Look saved"), savingLook.stem().u8string().c_str());
			return;
		}
		if (GetTickCount64() - savingLookAt < 5000)
			return;
		savingLookAt = 0;
		lookChanged = true;
		// The log in English, the notice in the menu's language.
		const char *unknown = TR_MARK("Couldn't tell which look is on.");
		const char *pattern = TR_MARK("%s wasn't written. Check that the Looks folder isn't read-only, then press Save look again.");
		const std::string file = savingLook.filename().u8string();
		const std::string text = savingLook.empty() ? std::string(unknown) : format(pattern, file.c_str());
		menu_log(("Save look failed: " + text).c_str());
		toast::show(toast::Kind::problem, tr("Look not saved"), savingLook.empty() ? std::string(tr(unknown)) : format(tr(pattern), file.c_str()));
	}

	void menu_log(const char *text)
	{
		static std::filesystem::path file;
		if (file.empty())
		{
			HMODULE self = nullptr;
			GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT, reinterpret_cast<LPCWSTR>(&menu_log), &self);
			wchar_t path[MAX_PATH] = {};
			GetModuleFileNameW(self, path, MAX_PATH);
			file = std::filesystem::path(path).parent_path() / L"OptiShadeMenu.log";
		}
		FILE *out = nullptr;
		if (_wfopen_s(&out, file.c_str(), L"a") != 0 || !out)
			return;
		SYSTEMTIME t;
		GetLocalTime(&t);
		std::fprintf(out, "%02u:%02u:%02u %s\n", t.wHour, t.wMinute, t.wSecond, text);
		std::fclose(out);
	}

	void Menu::revert_settings(Host &host)
	{
		settings.take_choices(saved);
		capturingKey = nullptr;
		resetSize = true;
		if (const FusionLink *link = host.fusion())
			link->revert();
	}

	// Closing the menu keeps the look's changes, as the effects runtime's own menu does. A look that was edited but
	// not saved is lost the next time effects reload (a game restart, a window resize, VR starting), and players
	// closed the menu believing their changes were kept. Revert, while the menu is open, still goes back to what was
	// saved before; the save is checked and a failure said, as with the button. Not while effects are loading: what
	// is on then isn't the look yet. Settings still wait for Save settings: one that stops the game is then gone
	// with the next start.
	void Menu::closed(Host &host)
	{
		settings.remember();
		if (lookChanged && host.effects().available() && !host.effects().effects_loading())
		{
			menu_log("Menu closed: the look's changes are saved");
			save_look(host.effects());
		}
		const bool changed = settings_changed();
		if (changed)
			toast::show(toast::Kind::warning, tr("Settings not saved"), tr("They'll be lost when the game closes. Open the menu and press Save settings to keep them."));
	}

	bool smooth_motion_on()
	{
		return GetModuleHandleW(L"NvPresent64.dll") != nullptr;
	}

	const char *fusion_state(const Settings &settings)
	{
		if (!fusion_engine_loaded(settings))
			return tr("Not installed in this game");
		if (smooth_motion_on())
			return tr("Off while NVIDIA Smooth Motion, RTX HDR or Dynamic Vibrance runs");
		// Fusion Engine starts its menu link from its first overlay frame, often 10 to 30 seconds after the game
		// starts: until then it is loaded and may already be upscaling, only not talking to this menu yet.
		FILETIME created {}, exited {}, kernel {}, user {}, now {};
		if (GetProcessTimes(GetCurrentProcess(), &created, &exited, &kernel, &user))
		{
			GetSystemTimeAsFileTime(&now);
			const auto ticks = [](const FILETIME &t) { return (static_cast<unsigned long long>(t.dwHighDateTime) << 32) | t.dwLowDateTime; };
			if (ticks(now) > ticks(created) && ticks(now) - ticks(created) < 60ull * 10000000ull)
				return tr("Loaded, starting");
		}
		return tr("Loaded, its menu link didn't start");
	}

	bool fusion_engine_loaded(const Settings &settings)
	{
		wchar_t value[64] = {};
		GetPrivateProfileStringW(L"Install", L"Mode", L"", value, 64, settings.ini.c_str());
		if (_wcsicmp(value, L"full") != 0)
			return false;
		GetPrivateProfileStringW(L"Install", L"Loader", L"", value, 64, settings.ini.c_str());
		if (!value[0])
			return false;
		return GetModuleHandleW((settings.exeDir / value).c_str()) != nullptr;
	}
}
