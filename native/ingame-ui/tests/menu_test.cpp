// Developer only: the whole menu, driven frame by frame without a window or a graphics card. Every control on every page
// is pointed at and clicked, in several kinds of game, with stand-ins for Fusion Engine and the effects runtime:
//   - it has to do something (a setting, a page, a request, a notice, a list opening);
//   - Revert has to put every setting back as it was;
//   - Save settings has to leave a file that loads as what was on.
//   MenuTest.exe [all]     all: every control is listed, not only what failed
#include "../src/benchmark.h"
#include "../src/effects_blocked.h"
#include "../src/menu.h"
#include "../src/monitor.h"
#include "../src/perf_test.h"
#include "../src/toast.h"
#include "../src/widgets.h"
#include <imgui_internal.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <functional>
#include <map>
#include <set>
#include <sstream>
#include <string>
#include <vector>

using namespace optishade;
namespace fs = std::filesystem;

// Notices are counted, not drawn: they fade by the clock on the wall.
static int g_toasts = 0;
static std::string g_lastToast;
double optishade::g_testClock = 1.0;

namespace optishade::toast
{
	void show(Kind, std::string title, std::string detail, bool) { ++g_toasts; g_lastToast = title + (detail.empty() ? "" : ": " + detail); }
	void draw() {}
	bool active() { return false; }
}

namespace
{
	// One of the menu's measuring runs: how it starts, whether it runs and finished, its Undo, and whether V-Sync is off meanwhile.
	struct MeasuringRun { const char *name; std::function<void()> start; std::function<bool()> running, done; std::function<void()> undo; bool off; };
	int failed = 0, checked = 0;
	bool listAll = false;
	void check(bool ok, const std::string &what)
	{
		++checked;
		failed += ok ? 0 : 1;
		if (!ok || listAll)
			std::printf("%s %s\n", ok ? "ok  " : "FAIL", what.c_str());
	}

	// ---- What is on the page: every item the UI library lays out this frame.
	struct Item
	{
		ImGuiID id = 0;
		std::string label, window;
		ImRect box;
		bool disabled = false;
	};
	std::vector<Item> g_items;
	bool g_collect = false;
	bool g_readText = false; // the words the next frame draws, into g_text
	std::string g_text;

	// ---- Fusion Engine's settings and readings, as optishade_menu_host.cpp keeps them.
	struct Engine
	{
		std::map<std::string, std::string> values;
		std::set<std::string> everSet;
		int saves = 0;
	};
	Engine g_engine;

	std::string fmt(float v) { char t[32]; std::snprintf(t, sizeof(t), "%.3f", v); return t; }

	int engine_get(const char *key, char *out, int capacity)
	{
		std::string k = key;
		auto &v = g_engine.values;
		if (k == "nr.scaleAuto" && v.count("nr.scale"))
			return std::snprintf(out, capacity, "%s", v["nr.scale"] == "auto" ? "1" : "0");
		if (k == "nr.scale" && v.count(k) && v[k] == "auto")
			return std::snprintf(out, capacity, "1.000");
		if (k == "nr.brightness")
			k += "@" + v["nr.brightnessMode"];
		const auto found = v.find(k);
		return found == v.end() ? -1 : std::snprintf(out, capacity, "%s", found->second.c_str());
	}

	int engine_set(const char *key, const char *value)
	{
		const std::string k = key;
		auto &v = g_engine.values;
		const float f = static_cast<float>(std::atof(value));
		const int i = std::atoi(value);
		static const std::map<std::string, std::pair<float, float>> REAL = {
			{ "nr.intensity", { 0, 2 } }, { "nr.structure", { 0, 2 } }, { "nr.tone", { 0, 2 } }, { "nr.coolMinFps", { 20, 240 } }, { "nr.night", { 0, 1 } },
			{ "nr.highlightGuard", { 1, 8 } }, { "nr.highlightProtection", { 0, 100 } }, { "nr.colourKept", { 0, 2 } }, { "nr.detailKept", { 0, 2 } }, { "nr.split", { 0, 1 } } };
		static const std::map<std::string, std::pair<int, int>> WHOLE = {
			{ "nr.style", { 0, 2 } }, { "nr.preset", { 0, 99 } }, { "nr.passes", { 1, 5 } }, { "nr.coolFirst", { 0, 2 } }, { "nr.compare", { 0, 2 } }, { "fg.multiplier", { 2, 6 } }, { "mfg.count", { 0, 6 } }, { "upscaler.fsrIndex", { 0, 1 } }, { "vs.mode", { 0, 2 } }, { "vs.interval", { 1, 3 } } };
		static const std::set<std::string> FLAG = { "xp.feed", "xp.jitter", "xp.fgCamera", "xp.fsr", "card.spoof", "nr.enabled", "nr.skinProtection", "nr.memGuard", "gpu.recorder", "nr.halfRate", "nr.still", "nr.turns", "nr.feedSmoothing", "nr.beforeUpscale", "fg.enabled" };
		if (k.rfind("fg.", 0) == 0 && v["fg.route"].empty())
			return -1;
		if (k == "nr.scaleAuto") { if (i) v["nr.scale"] = "auto"; }
		else if (k == "nr.scale") v[k] = fmt(std::clamp(f, 0.5f, 1.0f));
		else if (k == "nr.coolTarget") v[k] = std::to_string(i <= 0 ? 0 : std::clamp(i, 30, 100));
		else if (k == "nr.brightnessMode") v[k] = i == 3 ? "3" : i == 1 ? "1" : "0";
		else if (k == "nr.brightness") v["nr.brightness@" + v["nr.brightnessMode"]] = fmt(std::clamp(f, 0.001f, 2000.0f));
		else if (k == "fl.screen") v["fl.limit"] = fmt(f);
		else if (k == "snap.take") return 0;
		else if (REAL.count(k)) v[k] = fmt(std::clamp(f, REAL.at(k).first, REAL.at(k).second));
		else if (WHOLE.count(k)) v[k] = std::to_string(std::clamp(i, WHOLE.at(k).first, WHOLE.at(k).second));
		else if (FLAG.count(k)) v[k] = i ? "1" : "0";
		else return -1;
		g_engine.everSet.insert(k);
		return 0;
	}
	void engine_save() { ++g_engine.saves; }
	const FusionControl CONTROL { 1, engine_get, engine_set, engine_save };

	// What Save settings and Revert answer for: not readings, nor what is only for this session.
	std::map<std::string, std::string> kept_engine()
	{
		auto v = g_engine.values;
		for (const char *k : { "nr.compare", "nr.split", "fl.limit" })
			v.erase(k);
		return v;
	}

	// ---- The effects runtime.
	class FakeEffects final : public Effects
	{
	public:
		bool there = true, on = true, performance = false;
		int calls = 0;
		fs::path look;
		std::vector<Technique> list;
		std::vector<FailedEffect> broken;
		std::vector<EffectSetting> settings;
		bool available() const override { return there; }
		fs::path current_look() const override { return there ? look : fs::path(); }
		bool effects_enabled() const override { return on; }
		bool performance_mode() const override { return performance; }
		const std::vector<Technique> &techniques() const override { return list; }
		bool effects_loading() const override { return false; }
		const std::vector<FailedEffect> &failed_effects() const override { return broken; }
		const std::vector<EffectSetting> &settings_of(const std::string &) override { return settings; }
		SnapshotState snapshot_state() const override { return SnapshotState::saved; }
		unsigned int snapshot_sequence() const override { return static_cast<unsigned int>(snapshots); }
		std::string snapshot_path() const override { return "Snapshot.png"; }
		void switch_look(const fs::path &to) override { ++calls; look = to; }
		void save_look() override { ++calls; }
		void save_look_as(const fs::path &) override { ++calls; }
		void revert_look() override { ++calls; }
		void set_effects_enabled(bool v) override { ++calls; on = v; }
		void set_technique(const Technique &t, bool v) override { ++calls; for (auto &x : list) if (x.name == t.name && x.effect == t.effect) x.enabled = v; }
		void reorder(const std::vector<Technique> &order) override { ++calls; list = order; }
		void set_setting(const std::string &, const EffectSetting &s) override { ++calls; for (auto &x : settings) if (x.name == s.name) x = s; }
		void reset_setting(const std::string &, const std::string &) override { ++calls; }
		void reload() override { ++calls; }
		void set_performance_mode(bool v) override { ++calls; performance = v; }
		void take_snapshot() override { ++calls; ++snapshots; }
		int snapshots = 0;
	};

	class FakeHost final : public Host
	{
	public:
		FakeEffects fx;
		FusionLink link { &CONTROL };
		bool fusionThere = true;
		unsigned int key = 0; // goes down for one frame
		bool ctrl = false, shift = false;
		bool key_pressed(unsigned int vk) override { return vk == key && key != 0; }
		bool key_down(unsigned int vk) override { return vk == VK_CONTROL ? ctrl : vk == VK_SHIFT ? shift : vk == key && key != 0; }
		void block_input() override {}
		const char *api_name() override { return "DirectX 12"; }
		Effects &effects() override { return fx; }
		FusionLink *fusion() override { return fusionThere ? &link : nullptr; }
	};

	std::string read_file(const fs::path &file)
	{
		std::ifstream in(file, std::ios::binary);
		std::ostringstream text;
		text << in.rdbuf();
		return text.str();
	}
	void write_file(const fs::path &file, const std::string &text)
	{
		fs::create_directories(file.parent_path());
		std::ofstream(file, std::ios::binary | std::ios::trunc) << text;
	}

	// ---- One kind of game: its folder, what Fusion Engine says and the menu.
	struct Game
	{
		std::string name;
		fs::path root;
		HMODULE module = nullptr;
		std::map<std::string, std::string> files;
		FakeHost host;
		Menu menu;

		std::map<fs::path, std::string> folder() const
		{
			std::map<fs::path, std::string> all;
			for (const auto &entry : fs::recursive_directory_iterator(root))
				if (entry.is_regular_file() && entry.path().extension() != L".dll" && entry.path().extension() != L".log")
					all[entry.path()] = read_file(entry.path());
			return all;
		}
		void put_back(const std::map<fs::path, std::string> &was) const
		{
			const auto now = folder();
			for (const auto &[file, text] : now)
				if (!was.count(file)) { std::error_code ec; fs::remove(file, ec); }
			for (const auto &[file, text] : was)
				if (const auto it = now.find(file); it == now.end() || it->second != text)
				{
					// A later time than what it takes the place of: within the same clock tick the menu can't see it changed.
					std::error_code ec, none;
					const auto before = fs::last_write_time(file, ec);
					write_file(file, text);
					if (!ec && fs::last_write_time(file, none) <= before) fs::last_write_time(file, before + std::chrono::milliseconds(20), none);
				}
			::WritePrivateProfileStringW(nullptr, nullptr, nullptr, menu.settings.prefs.c_str());
		}

		void frame(ImVec2 mouse = ImVec2(-1000, -1000), bool down = false)
		{
			ImGuiIO &io = ImGui::GetIO();
			io.AddMousePosEvent(mouse.x, mouse.y);
			io.AddMouseButtonEvent(0, down);
			io.DeltaTime = 1.0f / 60.0f;
			menu.update(host);
			host.key = 0;
			host.ctrl = host.shift = false;
			ImGui::NewFrame();
			g_items.clear();
			g_collect = true;
			if (g_readText) ImGui::LogToBuffer();
			menu.draw_window(host);
			if (g_readText) { g_text = ImGui::GetCurrentContext()->LogBuffer.c_str(); ImGui::LogFinish(); }
			g_collect = false;
			menu.draw_overlay();
			ImGui::EndFrame();
			ImGui::Render();
		}
		void settle(int frames = 3) { for (int i = 0; i < frames; ++i) frame(); }

		std::vector<Item> items(const std::function<bool(const Item &)> &want) const
		{
			std::vector<Item> found;
			ImGuiContext &g = *ImGui::GetCurrentContext();
			for (const Item &item : g_items)
			{
				bool window = false;
				for (const ImGuiWindow *w : g.Windows)
					window |= w->ChildId == item.id || w->ID == item.id;
				if (!window && want(item) && std::none_of(found.begin(), found.end(), [&](const Item &o) { return o.id == item.id; }))
					found.push_back(item);
			}
			return found;
		}
		const Item *find(ImGuiID id) const
		{
			for (const Item &item : g_items)
				if (item.id == id) return &item;
			return nullptr;
		}
		// Points at an item and clicks it at `part` of its width. False when the mouse finds something else there.
		bool click(ImGuiID id, float part)
		{
			const Item *item = find(id);
			if (!item) return false;
			const ImVec2 at(item->box.Min.x + item->box.GetWidth() * part, item->box.GetCenter().y);
			frame(at); frame(at);
			const ImGuiContext &g = *ImGui::GetCurrentContext();
			const bool hit = g.HoveredId == id || g.HoveredIdPreviousFrame == id;
			frame(at, true); frame(at, true); frame(at); frame(at);
			return hit;
		}
	};

	struct State
	{
		std::map<std::string, std::string> engine;
		Settings settings;
		std::map<fs::path, std::string> files;
		FakeEffects fx;
		int page = 0, toasts = 0;
		std::string editorEffect, editorTechnique;
		int editorFilter = 0;
		size_t popups = 0;
		bool open = true, capturing = false, lookChanged = false;
		std::string text;
	};
	State state_of(Game &g)
	{
		State s;
		s.engine = g_engine.values;
		s.settings = g.menu.settings;
		s.files = g.folder();
		s.fx = g.host.fx;
		s.page = g.menu.page;
		s.toasts = g_toasts;
		s.editorEffect = g.menu.editorEffect;
		s.editorTechnique = g.menu.editorTechnique;
		s.editorFilter = g.menu.editorFilter;
		s.popups = ImGui::GetCurrentContext()->OpenPopupStack.Size;
		s.open = g.menu.open;
		s.capturing = g.menu.capturingKey != nullptr;
		s.lookChanged = g.menu.lookChanged;
		s.text = std::string(g.menu.settingSearch) + "|" + g.menu.newLookName + "|" + g.menu.effectSearch + "|" + g.menu.editorFxSearch + "|" + g.menu.editorSetSearch + "|" + g.menu.lookSearch
			+ "|" + g.menu.editorEffect + "|" + g.menu.editorTechnique + "|" + std::to_string(g.menu.editorFilter) + "|" + g.menu.pendingLook.string();
		return s;
	}
	std::string changes(const State &a, const State &b)
	{
		std::string what;
		for (const auto &[k, v] : b.engine)
			if (const auto it = a.engine.find(k); it == a.engine.end() || it->second != v)
				what += " " + k + "=" + v;
		if (!b.settings.same_choices(a.settings) || b.settings.favouriteLooks != a.settings.favouriteLooks || b.settings.favouriteEffects != a.settings.favouriteEffects) what += " menu setting";
		if (b.fx.calls != a.fx.calls) what += " effects request";
		if (b.page != a.page) what += " page " + std::to_string(b.page);
		if (b.open != a.open) what += " menu closed";
		if (b.capturing != a.capturing) what += " waiting for a key";
		if (b.popups != a.popups) what += " list opened";
		if (b.text != a.text) what += " page view";
		if (b.lookChanged != a.lookChanged) what += " look changed";
		if (b.toasts != a.toasts) what += " notice (" + g_lastToast + ")";
		if (b.files != a.files) what += " file";
		return what;
	}
	void put_back(Game &g, const State &s)
	{
		// Open again first: what runs with the menu closed (Best settings, Measure) stops and puts its own things back.
		g.menu.open = true;
		g.settle(2);
		ImGui::ClosePopupsOverWindow(nullptr, false);
		ImGui::ClearActiveID();
		g.host.link.save();
		g_engine.values = s.engine;
		g.menu.settings = s.settings;
		g.menu.capturingKey = nullptr;
		g.menu.lookChanged = s.lookChanged;
		g.menu.page = s.page;
		g.menu.pendingLook.clear();
		g.menu.settingSearch[0] = g.menu.newLookName[0] = g.menu.effectSearch[0] = g.menu.editorFxSearch[0] = g.menu.editorSetSearch[0] = g.menu.lookSearch[0] = '\0';
		g.menu.editorFilter = s.editorFilter;
		g.menu.editorEffect = s.editorEffect;
		g.menu.editorTechnique = s.editorTechnique;
		g.host.fx = s.fx;
		g.put_back(s.files);
		g.settle(3);
		g.menu.resetSize = true; // the window as tall as every page again
		g.settle(2);
		// Notices so far belong to what was used before.
		g_toasts = s.toasts;
	}

	// After a click: the settings go back with Revert, and are kept with Save settings.
	void check_save_and_revert(Game &g, const State &before, const std::string &name)
	{
		const auto engineNow = kept_engine();
		const Settings settingsNow = g.menu.settings;
		auto engineWas = before.engine;
		for (const char *k : { "nr.compare", "nr.split", "fl.limit" })
			engineWas.erase(k);
		const bool differs = engineNow != engineWas || !settingsNow.same_choices(before.settings);
		check(g.menu.settings_changed() == differs, name + ": \"Settings not saved\" is shown exactly when something changed");
		if (!differs)
			return;
		const auto unsaved = g_engine.values;
		g.menu.revert_settings(g.host);
		check(kept_engine() == engineWas && g.menu.settings.same_choices(before.settings), name + ": Revert puts it back");
		check(!g.menu.settings_changed(), name + ": nothing left to save after Revert");
		// On again, and saved.
		g_engine.values = unsaved;
		g.menu.settings = settingsNow;
		const int saves = g_engine.saves;
		g.menu.save_settings(g.host);
		Settings again;
		again.load(g.module);
		check(again.same_choices(settingsNow), name + ": Save settings leaves a file that loads the same");
		check(g_engine.saves == saves + (g.host.fusionThere ? 1 : 0) && !g.menu.settings_changed(), name + ": Fusion Engine saves too, and nothing is left to save");
		g.menu.saved = before.settings;
	}

	std::string shown(const std::string &label)
	{
		if (label.empty())
			return "(list)";
		const size_t at = label.find("###");
		return at == std::string::npos ? label : label.substr(0, at) + " [" + label.substr(at + 3) + "]";
	}

	// Clicks one item in the ways a player would until something happens. What changed, or empty.
	std::string use(Game &g, const Item &item, const State &before, bool &hit)
	{
		hit = false;
		const size_t laidOut = g_items.size();
		for (const float part : { 0.5f, 0.12f, 0.88f, 0.3f })
		{
			hit |= g.click(item.id, part);
			ImGuiContext &c = *ImGui::GetCurrentContext();
			if (item.label == "##valuebox")
			{
				// A number box: a click, a number, Enter.
				g.settle(2);
				ImGui::GetIO().AddInputCharactersUTF8(part == 0.5f ? "1.3" : "77");
				g.frame(); g.frame();
				ImGui::GetIO().AddKeyEvent(ImGuiKey_Enter, true); g.frame();
				ImGui::GetIO().AddKeyEvent(ImGuiKey_Enter, false); g.settle(3);
				const std::string typed = changes(before, state_of(g));
				if (!typed.empty())
					return typed;
				continue;
			}
			if (c.ActiveId == item.id && c.InputTextState.ID == item.id)
			{
				ImGui::GetIO().AddInputCharactersUTF8("vi");
				g.frame(); g.frame();
				const bool typed = c.InputTextState.TextLen >= 2;
				ImGui::ClearActiveID();
				return typed ? " text typed" : "";
			}
			const std::string what = changes(before, state_of(g));
			if (!what.empty())
				return what;
			if (item.label.find("###cat") != std::string::npos)
			{
				// A section's heading folds it: what is in it goes, and comes back.
				g.settle(3);
				const size_t folded = g_items.size();
				g.click(item.id, part);
				g.settle(3);
				return folded != laidOut && g_items.size() == laidOut ? " folds and unfolds" : "";
			}
		}
		// A number to drag.
		if (const Item *there = g.find(item.id))
		{
			const ImVec2 at = there->box.GetCenter();
			g.frame(at); g.frame(at); g.frame(at, true);
			for (int i = 1; i <= 12; ++i)
				g.frame(ImVec2(at.x + 8.0f * i, at.y), true);
			g.settle(3);
			return changes(before, state_of(g));
		}
		return "";
	}

	// Nothing to do on a click, by design.
	// What is on already: the filter, the effect being edited, the multiplier or mode in use, shortcuts at their defaults.
	bool expected_idle(const Game &g, const Item &item)
	{
		const MfgMode mode = const_cast<Game &>(g).menu.mfg.status().requestedMode;
		const bool xess = g_engine.values["fg.route"] == "xefg";
		if (item.label == "##tile") // the first of the row that is on: 2x
			return (xess && g_engine.values["fg.multiplier"] == "2") || !xess;
		if (const size_t at = item.label.find("vsync-"); at != std::string::npos && item.label.find("vsync-every") == std::string::npos)
			return g_engine.values["vs.mode"] == item.label.substr(at + 6, 1); // only the one already on
		return item.label.find("###filter0") != std::string::npos || item.label == "Vibrance##row" || item.label.find("###restore-keys") != std::string::npos || item.label.find("###reset-defaults") != std::string::npos
			|| (item.label.find("Follow game") == 0 && mode == MfgMode::follow)
			|| (item.label.find("Fixed") == 0 && std::atoi(g_engine.values["mfg.count"].c_str()) >= 2); // RTX 20 and 30
	}

	const char *OUTSIDE[] = { "###open-log-folder", "###github", "###report-problem", "##tint", "###copy-report" };

	void drive_page(Game &g, int page, const char *title)
	{
		g.menu.open = true;
		g.menu.page = page;
		g.settle(20);
		const State start = state_of(g);
		const auto onPage = [](const Item &item) { return item.window.find("##page") != std::string::npos; };
		const std::vector<Item> items = g.items(onPage);
		std::printf("     %s, %s: %d controls\n", g.name.c_str(), title, static_cast<int>(items.size()));
		for (const Item &item : items)
		{
			const std::string name = g.name + " / " + title + " / " + shown(item.label);
			if (item.disabled)
			{
				if (listAll) std::printf("     %s: greyed out\n", name.c_str());
				continue;
			}
			// Those that open Explorer or the browser, press the add-on's own key or fill the clipboard on this PC.
			if (std::any_of(std::begin(OUTSIDE), std::end(OUTSIDE), [&](const char *part) { return item.label.find(part) != std::string::npos; }))
				continue;
			if (!g.find(item.id))
			{
				check(false, name + ": gone from the page after something else was used");
				continue;
			}
			bool hit = false;
			const std::string what = use(g, item, start, hit);
			check(hit, name + ": can be pointed at");
			if (item.label.empty() && !hit)
			{
				put_back(g, start);
				continue; // laid out, not a control
			}
			const bool list = what.find("list opened") != std::string::npos;
			check(!what.empty() || expected_idle(g, item), name + ":" + (what.empty() ? " NOTHING HAPPENS" : what));
			if (g.menu.capturingKey)
			{
				g.host.key = VK_F7;
				g.frame(); g.frame();
				check(g.menu.capturingKey == nullptr && !g.menu.settings.same_choices(start.settings), name + ": takes the key pressed");
			}
			if (!list)
			{
				if (g.menu.open)
					check_save_and_revert(g, start, name);
				put_back(g, start);
				continue;
			}
			// A list: every choice in it.
			const auto inList = [](const Item &i) { return i.window.rfind("##Combo", 0) == 0 || i.window.rfind("##Popup", 0) == 0 || i.window.rfind("##Menu", 0) == 0; };
			g.settle(2);
			const State open = state_of(g);
			const std::vector<Item> choices = g.items(inList);
			check(!choices.empty(), name + ": the list has choices");
			int idle = 0;
			for (const Item &choice : choices)
			{
				if (choice.disabled || choice.label.empty()) continue;
				const std::string pick = name + " > " + shown(choice.label);
				bool found = false;
				const std::string did = use(g, choice, open, found);
				State now = state_of(g);
				now.popups = open.popups;
				const std::string real = changes(open, now);
				if (real.empty() && did.find("text typed") == std::string::npos) ++idle;
				check(found, pick + ": can be pointed at");
				if (listAll) std::printf("     %s:%s\n", pick.c_str(), real.c_str());
				check_save_and_revert(g, start, pick);
				put_back(g, start);
				bool again = false;
				use(g, item, start, again);
				g.settle(2);
			}
			// The one already on changes nothing; every other one has to. The goal of Best settings and the preset to load are
			// picked for the button beside them (workflows() uses them).
			const bool forButton = std::any_of(choices.begin(), choices.end(), [](const Item &c) { return c.label.find("Best look") == 0 || c.label.find("##preset") != std::string::npos; });
			check(idle <= 1 || forButton, name + ": " + std::to_string(idle) + " choices in the list do nothing");
			put_back(g, start);
		}
	}

	const char *TITLES[] = { "Home", "Image effects", "Look editor", "Performance", "Neural rendering", "Settings", "Monitoring", "Glass cockpit", "Keys" };

	fs::path g_base;

	std::unique_ptr<Game> make(const std::string &name, const std::string &installed, const std::map<std::string, std::string> &extra, const std::map<std::string, std::string> &engine, bool fusion = true, bool effects = true)
	{
		auto g = std::make_unique<Game>();
		g->name = name;
		g->root = g_base / name;
		const fs::path folder = g->root / L"OptiShade";
		fs::create_directories(folder / L"Looks");
		// The menu finds its folder from its own file: a copy of a system DLL, never run, stands in for it.
		wchar_t system[MAX_PATH] = {};
		GetSystemDirectoryW(system, MAX_PATH);
		fs::copy_file(fs::path(system) / L"version.dll", folder / L"OptiShadeMenu.dll", fs::copy_options::overwrite_existing);
		g->module = LoadLibraryExW((folder / L"OptiShadeMenu.dll").c_str(), nullptr, DONT_RESOLVE_DLL_REFERENCES);
		// As tall as every page: nothing is scrolled out of reach.
		write_file(folder / L"OptiShadePrefs.ini", "[Appearance]\r\nScale=100\r\n[Window]\r\nWidth=800\r\nHeight=9000\r\n[Menu]\r\nStartupNotice=1\r\n");
		write_file(folder / L"OptiShade.ini", installed);
		for (const char *look : { "One", "Two", "Three" })
			write_file(folder / L"Looks" / (std::string(look) + ".ini"), "Techniques=\r\n");
		write_file(folder / L"Settings presets" / L"Mine.ini", "[Preset]\r\nName=Mine\r\n[Fusion]\r\nnr.style=2\r\nnr.scale=0.75\r\nnr.scaleAuto=0\r\n[Menu]\r\nFpsLock=60\r\nScreenCap=0\r\n");
		write_file(folder / L"Settings presets" / L"Other.ini", "[Preset]\r\nName=Other\r\n[Menu]\r\nFpsLock=90\r\n");
		for (const auto &[file, text] : extra)
			write_file(g->root / file, text);
		g_engine.values = engine;
		g_engine.values.try_emplace("fg.route", "");
		g_engine.values.try_emplace("fg.multiplier", "2");
		g_engine.values.try_emplace("nr.brightnessMode", "3");
		g->host.fusionThere = fusion;
		FakeEffects &fx = g->host.fx;
		fx.there = effects;
		fx.look = folder / L"Looks" / L"One.ini";
		fx.list = { { "Vibrance", "Vibrance.fx", "Vibrance", true }, { "Bloom", "Bloom.fx", "Bloom", false }, { "Curves", "Curves.fx", "Curves", true } };
		EffectSetting real, whole, flag, combo, colour;
		real.name = real.label = "Strength"; real.uiType = "slider"; real.real[0] = 0.4f; real.category = "Main";
		whole.name = whole.label = "Radius"; whole.uiType = "slider"; whole.kind = EffectSetting::Kind::whole; whole.whole[0] = 3; whole.category = "Main";
		flag.name = flag.label = "Dither"; flag.kind = EffectSetting::Kind::flag; flag.category = "More";
		combo.name = combo.label = "Mode"; combo.uiType = "combo"; combo.kind = EffectSetting::Kind::whole; combo.items = { "Soft", "Hard", "None" }; combo.category = "More";
		colour.name = colour.label = "Tint"; colour.uiType = "color"; colour.components = 3; colour.real[0] = colour.real[1] = 0.5f; colour.category = "More";
		fx.settings = { real, whole, flag, combo, colour };
		g->menu.init(g->module);
		g->menu.open = true;
		return g;
	}

	std::map<std::string, std::string> engine_nvidia()
	{
		return {
			{ "card.maker", "NVIDIA" }, { "card.spoof", "0" }, { "upscaler.api", "DirectX 12" }, { "upscaler.name", "DLSS" }, { "upscaler.render", "2560x1440" }, { "upscaler.output", "3840x2160" }, { "upscaler.version", "310.5.0" },
			{ "upscaler.fsrVersions", "" }, { "upscaler.fsrIndex", "0" }, { "fl.limit", "0.000" }, { "fl.own", "0.000" }, { "vs.mode", "0" }, { "vs.interval", "1" }, { "gpu.recorder", "0" },
			{ "nr.enabled", "1" }, { "nr.fileFound", "1" }, { "nr.running", "1" }, { "nr.failure", "" }, { "nr.gpuMs", "6.200" }, { "nr.model", "310.6.0" }, { "nr.size", "3840x2160" }, { "nr.hdr", "1" }, { "nr.route", "driver" },
			{ "nr.style", "1" }, { "nr.preset", "0" }, { "nr.intensity", "1.000" }, { "nr.structure", "1.000" }, { "nr.tone", "1.000" }, { "nr.skinProtection", "1" }, { "nr.passes", "2" }, { "nr.turns", "0" }, { "nr.turnsNow", "0" },
			{ "nr.scale", "auto" }, { "nr.halfRate", "0" }, { "nr.halfRateNow", "0" }, { "nr.still", "1" }, { "nr.stillNow", "0" }, { "nr.night", "0.500" }, { "nr.darkNow", "0" },
			{ "nr.memGuard", "1" }, { "nr.memUsed", "9000" }, { "nr.memBudget", "22000" }, { "nr.memModel", "1.000" }, { "nr.memOnePass", "0" }, { "nr.memHeld", "0" }, { "nr.memSpent", "0" },
			{ "nr.coolTarget", "75" }, { "nr.coolFirst", "2" }, { "nr.coolMinFps", "50.000" }, { "nr.coolPower", "70" }, { "nr.coolWanted", "75" }, { "nr.coolModel", "1.000" }, { "nr.coolOnePass", "0" }, { "nr.coolVr", "0" }, { "nr.coolSpent", "0" }, { "nr.coolCard", "0" }, { "nr.coolFps", "0.000" },
			{ "nr.pictures", "500" }, { "nr.every", "1" }, { "nr.path", "1" }, { "nr.feedWanted", "0" }, { "nr.feedLoaded", "1" }, { "nr.feedSmoothing", "none" }, { "nr.beforeUpscale", "0" },
			{ "nr.brightnessMode", "3" }, { "nr.brightness@0", "100.000" }, { "nr.brightness@1", "2.000" }, { "nr.brightness@3", "1.000" }, { "nr.highlightGuard", "2.000" }, { "nr.highlightProtection", "50.000" }, { "nr.colourKept", "1.000" }, { "nr.detailKept", "1.000" },
			{ "nr.compare", "0" }, { "nr.split", "0.500" }, { "fg.route", "" }, { "fg.game", "1" }, { "fg.enabled", "0" }, { "fg.multiplier", "2" }, { "fg.max", "0" }, { "fg.active", "0" }, { "fg.running", "0" }, { "fg.inputs", "upscaler" }, { "fg.shown", "2" }, { "fg.problem", "" }, { "sl.old", "0" },
			{ "snap.wanted", "0" }, { "snap.state", "" }, { "snap.seq", "0" }, { "snap.path", "" }, { "xp.enabled", "0" } };
	}
	std::map<std::string, std::string> with(std::map<std::string, std::string> base, const std::map<std::string, std::string> &more)
	{
		for (const auto &[k, v] : more) base[k] = v;
		return base;
	}

	void drive(Game &g)
	{
		for (int page = 0; page < page_count; ++page)
		{
			if (page == page_neural && !Settings::card.empty() && Settings::card != "nvidia") continue; // not in the list on those cards
			if (page == page_cockpit && g.name != "MSFS-2024") continue; // Microsoft Flight Simulator 2024 with GlassFix
			drive_page(g, page, TITLES[page]);
		}
	}

	// Header, page list, search and the footer's buttons, clicked as a player would.
	void drive_frame(Game &g)
	{
		g.menu.page = page_home;
		g.settle(20);
		const State start = state_of(g);
		for (const Item &item : g.items([](const Item &i) { return i.window.find("##navigation") != std::string::npos; }))
		{
			g.menu.page = page_home;
			g.settle(5);
			bool hit = false;
			const int was = g.menu.page;
			g.click(item.id, 0.5f);
			(void)hit;
			if (shown(item.label) != shown("Home") && g.menu.page == was && listAll)
				std::printf("     page list / %s: stays on Home\n", shown(item.label).c_str());
			put_back(g, start);
		}
		const auto press = [&](const char *label) {
			for (const Item &i : g.items([&](const Item &x) { return x.label == label && x.window.find("##page") == std::string::npos; }))
				return !i.disabled && g.click(i.id, 0.5f);
			return false;
		};
		// Change on Settings, Revert with its button.
		g.menu.page = page_settings;
		g.settle(20);
		check(!press("Revert"), g.name + " / footer / Revert is greyed out with nothing to undo");
		g.menu.settings.accent = 3;
		g.host.link.set("nr.scale", 0.75f);
		g.settle(3);
		check(press("Revert") && g.menu.settings.accent == start.settings.accent && g_engine.values["nr.scale"] == "auto", g.name + " / footer / Revert button puts settings back, Automatic model size too");
		g.menu.settings.accent = 3;
		g.host.link.set("nr.style", 2);
		g.settle(3);
		check(press("Save settings"), g.name + " / footer / Save settings can be pressed");
		Settings again;
		again.load(g.module);
		check(again.accent == 3 && !g.menu.settings_changed(), g.name + " / footer / Save settings writes the file");
		put_back(g, start);
		g.menu.saved = start.settings;
		// Save look and Revert on the look pages.
		g.menu.page = page_effects;
		g.settle(20);
		g.menu.lookChanged = true;
		g.settle(3);
		int calls = g.host.fx.calls;
		check(press("Save look") && g.host.fx.calls == calls + 1 && !g.menu.lookChanged, g.name + " / footer / Save look asks the effects runtime to save");
		g.menu.lookChanged = true;
		g.settle(3);
		calls = g.host.fx.calls;
		check(press("Revert") && g.host.fx.calls == calls + 1 && !g.menu.lookChanged, g.name + " / footer / Revert on a look page puts the look back");
		put_back(g, start);
		check(press("Close") && !g.menu.open, g.name + " / header / Close closes the menu");
		put_back(g, start);
	}

	// Each shortcut, with the menu closed: does its job and is kept.
	void drive_keys(Game &g)
	{
		const State start = state_of(g);
		Settings &s = g.menu.settings;
		s.snapshotKey = { VK_F1 }; s.swapKey = { VK_F2 }; s.fpsKey = { VK_F3 }; s.fpsCycleKey = { VK_F4 }; s.frameGenKey = { VK_F6 }; s.neuralKey = { VK_F8 }; s.navigationKey = { VK_F9 };
		s.swapLook1 = g.root / L"OptiShade" / L"Looks" / L"One.ini";
		s.swapLook2 = g.root / L"OptiShade" / L"Looks" / L"Two.ini";
		std::wstring why;
		s.save(why);
		g.menu.saved = s;
		g.menu.open = false;
		g.settle(2);
		const auto press = [&](unsigned int vk, const char *name, bool ctrlShift = false) {
			const State before = state_of(g);
			g.host.key = vk; g.host.ctrl = g.host.shift = ctrlShift;
			g.frame();
			const State after = state_of(g);
			const std::string what = changes(before, after);
			check(!what.empty() || after.open != before.open, g.name + " / key / " + name + ":" + (what.empty() ? (after.open != before.open ? " opens or closes the menu" : " NOTHING HAPPENS") : what));
			g.settle(2);
		};
		press(VK_F1, "Snapshot");
		press(VK_F2, "Look hot-swap");
		press(VK_F3, "FPS counter");
		press(VK_F4, "Hardware monitor detail");
		press(VK_F6, "Frame generation");
		press(VK_F8, "Neural rendering");
		press(VK_F9, "Navigation");
		Settings again;
		again.load(g.module);
		check(again.same_choices(s), g.name + " / key / what the shortcuts changed is in the file");
		check(!g.menu.settings_changed(), g.name + " / key / and nothing is left unsaved");
		press(VK_INSERT, "Open the menu");
		check(g.menu.open, g.name + " / key / the menu is open");
		press(VK_INSERT, "Close the menu");
		check(!g.menu.open, g.name + " / key / and closed");
		press('O', "Recovery shortcut", true);
		check(g.menu.open, g.name + " / key / the recovery shortcut opens it");
		put_back(g, start);
		g.menu.saved = start.settings;
		g.menu.settings.save(why);
	}

	// Things a player does in several steps.
	void workflows(Game &g)
	{
		const State start = state_of(g);
		const auto item = [&](const char *part, bool popup = false) -> ImGuiID {
			for (const Item &i : g.items([&](const Item &x) { return x.label.find(part) != std::string::npos && (popup || x.window.find("##page") != std::string::npos); }))
				return i.id;
			return 0;
		};
		const auto type = [&](const char *box, const char *text) {
			g.click(item(box), 0.3f);
			// Over whatever is in it.
			ImGuiIO &io = ImGui::GetIO();
			io.AddKeyEvent(ImGuiMod_Ctrl, true); io.AddKeyEvent(ImGuiKey_A, true); g.frame();
			io.AddKeyEvent(ImGuiKey_A, false); io.AddKeyEvent(ImGuiMod_Ctrl, false); g.frame();
			io.AddInputCharactersUTF8(text);
			g.settle(3);
		};
		// The list beside a button: opened, and one picked.
		const auto pick = [&](const char *beside, const char *choice) {
			const Item *button = g.find(item(beside));
			if (!button) return false;
			const ImRect box = button->box;
			ImGuiID list = 0;
			float nearest = 1e9f;
			for (const Item &i : g.items([&](const Item &x) { return x.label.empty() && x.window.find("##page") != std::string::npos; }))
			{
				const float away = std::fabs(i.box.GetCenter().y - box.GetCenter().y);
				if (i.box.GetHeight() < 60 && away < nearest) { nearest = away; list = i.id; }
			}
			g.click(list, 0.5f);
			g.settle(2);
			const ImGuiID wanted = item(choice, true);
			return wanted && g.click(wanted, 0.5f);
		};
		const fs::path presets = g.menu.settings.folder / L"Settings presets";
		g.menu.page = page_settings;
		g.settle(20);
		// Load the second preset, then the first.
		g_engine.values["vs.mode"] = "1"; // the presets below are from before it
		check(pick("Load", "Other##preset") && g.click(item("Load"), 0.5f) && g.menu.settings.fpsLock == 90, "presets: the one picked is the one loaded");
		check(pick("Load", "Mine##preset") && g.click(item("Load"), 0.5f) && g.menu.settings.fpsLock == 60 && g_engine.values["nr.style"] == "2" && g_engine.values["nr.scale"] == "0.750", "presets: Load puts its settings on");
		check(g_engine.values["vs.mode"] == "1", "presets: one without V-Sync in it leaves V-Sync as it is");
		check(g.menu.settings_changed(), "presets: and asks for Save settings");
		// What is on, under a new name, and back again.
		type("##presetname", "Night flight");
		check(g.click(item("Save"), 0.5f) && fs::exists(presets / L"Night flight.ini"), "presets: Save writes it under the name typed");
		g.menu.revert_settings(g.host);
		check(g_engine.values["nr.scale"] == "auto" && g.menu.settings.fpsLock == 0, "presets: Revert undoes a loaded preset, Automatic model size too");
		g.settle(3);
		check(pick("Load", "Night flight##preset") && g.click(item("Load"), 0.5f) && g.menu.settings.fpsLock == 60 && g_engine.values["nr.scale"] == "0.750", "presets: a saved preset loads the same");
		// The lock (60 here) is the game's own frame rate: Fusion Engine is asked for it times the frames shown, also where
		// the count at the screen can't tell (X-Plane has no latency markers and reads 1: 30 with 3x was 15).
		{
			const auto before = g_engine.values;
			const auto limit = [&](const char *active, const char *running, const char *counted) {
				g_engine.values["fg.active"] = active; g_engine.values["fg.running"] = running; g_engine.values["fg.shown"] = counted;
				Sleep(3100); // looked at every three seconds
				g.settle(3);
				return std::atof(g_engine.values["fl.limit"].c_str());
			};
			check(limit("1", "3", "1") == 180, "lock: 3x without markers, three frames shown for each of the game's");
			check(limit("0", "3", "1") == 60, "lock: frame generation off, the lock itself");
			check(limit("0", "0", "4") == 240, "lock: the game's own frame generation, as counted at the screen");
			for (const char *k : { "fg.active", "fg.running", "fg.shown", "fl.limit" })
				g_engine.values[k] = before.at(k);
		}
		check(g.click(item("Delete"), 0.5f) && !fs::exists(presets / L"Night flight.ini") && fs::exists(presets / L"Mine.ini") && fs::exists(presets / L"Other.ini"), "presets: Delete removes only the one picked");
		put_back(g, start);
		// Automatic model size in a preset.
		g.menu.page = page_settings;
		g.settle(3);
		type("##presetname", "Auto");
		g.click(item("Save"), 0.5f);
		g.host.link.set("nr.scale", 0.5f);
		g.settle(3);
		check(pick("Load", "Auto##preset") && g.click(item("Load"), 0.5f) && g_engine.values["nr.scale"] == "auto", "presets: Automatic model size is kept in a preset");
		put_back(g, start);
		// A new look.
		g.menu.page = page_effects;
		g.settle(20);
		type("##newlook", "My look");
		const int calls = g.host.fx.calls;
		check(g.click(item("###savenewlook"), 0.5f) && g.host.fx.calls > calls, "looks: Save as a new look asks for it under the name typed");
		put_back(g, start);
		// Best settings runs for the goal picked.
		g.menu.page = page_performance;
		g.settle(20);
		check(pick("###nrbeststart", "Light") && g.click(item("###nrbeststart"), 0.5f), "Best settings: Light can be picked and started");
		g.settle(3);
		check(bench::running() && bench::result().goal == bench::Goal::light, "Best settings: runs for the goal picked");
		put_back(g, start);
		check(!bench::running(), "Best settings: stops when the menu opens");
		// Default shortcuts.
		g.menu.page = page_keybinds;
		g.menu.settings.key = { VK_F7 };
		g.menu.settings.customMenuKey = true;
		g.menu.settings.fpsKey = { VK_F3 };
		g.settle(5);
		check(g.click(item("###restore-keys"), 0.5f) && g.menu.settings.same_choices(start.settings), "keys: Restore default shortcuts");
		// A key in use can't be given twice; Esc leaves it as it was.
		g.click(item("###change"), 0.5f);
		check(g.menu.capturingKey == &g.menu.settings.key, "keys: Change waits for a key");
		g.host.key = 'O'; g.host.ctrl = g.host.shift = true;
		g.frame(); g.frame();
		check(g.menu.capturingKey == nullptr && g.menu.settings.same_choices(start.settings), "keys: one that is taken is refused");
		g.click(item("###change"), 0.5f);
		g.host.key = VK_ESCAPE;
		g.frame(); g.frame();
		check(g.menu.capturingKey == nullptr && g.menu.settings.same_choices(start.settings) && g.menu.open, "keys: Esc cancels");
		put_back(g, start);
	}

	// Choices that are one thing to the player and two settings to Fusion Engine.
	void pairs(Game &g)
	{
		FusionLink &link = g.host.link;
		const auto was = kept_engine();
		link.set("nr.scale", 0.75f);
		link.set("nr.scaleAuto", 1);
		check(!FusionLink::unsaved(), "model size: 75% and back to Automatic leaves nothing to save");
		link.set("nr.scale", 0.5f);
		link.revert();
		check(kept_engine() == was, "model size: Revert goes back to Automatic, not to a fixed size");
		g_engine.values["nr.scale"] = "0.750";
		link.set("nr.scaleAuto", 1);
		check(FusionLink::unsaved(), "model size: Automatic is a change from 75%");
		link.revert();
		check(g_engine.values["nr.scale"] == "0.750", "model size: Revert goes from Automatic back to 75%");
		g_engine.values["nr.scale"] = "auto";
		// Brightness, one for each way of measuring it.
		link.set("nr.brightness", 1.5f);
		link.set("nr.brightnessMode", 1);
		link.set("nr.brightness", 4.0f);
		link.set("nr.brightnessMode", 0);
		link.revert();
		check(kept_engine() == was, "brightness: Revert puts each way of measuring back with its own value");
		link.set("nr.brightnessMode", 1);
		link.set("nr.brightness", 4.0f);
		link.set("nr.brightnessMode", 3);
		check(FusionLink::unsaved(), "brightness: another way's value is still a change");
		link.revert();
		check(kept_engine() == was, "brightness: and Revert puts it back");
		// Best settings, stopped by opening the menu: the player's own settings, Automatic too.
		g.menu.open = true;
		bench::request(bench::Goal::balanced);
		g.settle(5);
		check(bench::running() && !g.menu.open, "Best settings: starts and closes the menu");
		g_engine.values["nr.passes"] = "1";
		link.set("nr.scale", 0.5f);
		g.menu.open = true;
		g.settle(3);
		check(!bench::running(), "Best settings: opening the menu stops it");
		check(kept_engine() == was, "Best settings: and everything is as the player had it, Automatic model size too");
		link.save();
	}
}

// The UI library's own hooks for tests: every item it lays out.
void ImGuiTestEngineHook_ItemAdd(ImGuiContext *ctx, ImGuiID id, const ImRect &bb, const ImGuiLastItemData *data)
{
	if (!g_collect || id == 0)
		return;
	Item item;
	item.id = id;
	item.box = bb;
	item.window = ctx->CurrentWindow->Name;
	item.disabled = ((data ? data->ItemFlags : ctx->CurrentItemFlags) & ImGuiItemFlags_Disabled) != 0;
	g_items.push_back(std::move(item));
}
void ImGuiTestEngineHook_ItemInfo(ImGuiContext *, ImGuiID id, const char *label, ImGuiItemStatusFlags)
{
	if (!g_collect || !label)
		return;
	for (auto it = g_items.rbegin(); it != g_items.rend(); ++it)
		if (it->id == id) { it->label = label; return; }
}
void ImGuiTestEngineHook_Log(ImGuiContext *, const char *, ...) {}
const char *ImGuiTestEngine_FindItemDebugLabel(ImGuiContext *, ImGuiID) { return nullptr; }

int main(int argc, char **argv)
{
	listAll = argc > 1 && std::string(argv[1]) == "all";
	std::setvbuf(stdout, nullptr, _IONBF, 0);
	std::error_code ec;
	// "part 2 8": only the third of eight shares of the menus, in a folder of its own; scripts/test-native.cjs runs them side
	// by side and puts the settings reached together again.
	const bool shared = argc > 3 && std::string(argv[1]) == "part";
	const int part = shared ? std::atoi(argv[2]) : 0, parts = shared ? (std::max)(1, std::atoi(argv[3])) : 1;
	int cases = 0;
	g_base = fs::absolute(shared ? L"menu-test-" + std::to_wstring(part) : std::wstring(L"menu-test"));
	fs::remove_all(g_base, ec);

	// Why Image Effects didn't start, from its own log.
	{
		const std::string line = "15:18:02 | WARN | Another instance was already loaded from ";
		check(effects_blocked_by(line + "'C:\\Games\\Sim\\dxgi.dll'! Aborting") == "dxgi.dll", "effects log: names the mod that started first");
		check(effects_blocked_by(line + "'C:\\Games\n").empty(), "effects log: a cut-off line names nothing");
		check(effects_blocked_by("15:18:02 | INFO | Initializing ...").empty(), "effects log: a normal start names nothing");
		check(effects_blocked_in(g_base).empty(), "effects log: no log names nothing");
	}

	const long long now = std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
	const std::string MFG = "[OptiMFG]\r\nControlFile=control.json\r\nStatusFile=status.json\r\n";
	const std::map<std::string, std::string> MFG_FILES = {
		{ "control.json", "{\"version\":13,\"followGame\":true,\"mode\":\"follow\",\"multiplier\":2,\"dynamicTargetFrameRate\":0}" },
		{ "status.json", "{\"heartbeat\":" + std::to_string(now) + ",\"appliedMode\":\"follow\",\"appliedMultiplier\":2,\"appliedFrameGenerationOn\":true,\"gameFrameGenerationOn\":true,\"safeMaximumMultiplier\":6,\"dynamicMfgSupportKnown\":true,\"dynamicMfgSupported\":true}" } };

	const auto run = [&](std::unique_ptr<Game> g, const std::function<void(Game &)> &more = {}) {
		if (cases++ % parts != part)
		{
			FreeLibrary(g->module);
			return;
		}
		ImGui::CreateContext();
		ImGuiIO &io = ImGui::GetIO();
		io.IniFilename = nullptr;
		io.DisplaySize = ImVec2(2000, 20000);
		io.ConfigInputTrickleEventQueue = false;
		ImFontAtlasBuildSetupFontLoader(io.Fonts, ImFontAtlasGetFontLoaderForStbTruetype());
		io.BackendFlags |= ImGuiBackendFlags_RendererHasTextures;
		io.Fonts->AddFontDefault();
		ImGui::GetCurrentContext()->TestEngineHookItems = true;
		g->menu.settings.windowHeight = 900.0f;
		if (more) more(*g);
		drive(*g);
		ImGui::DestroyContext();
		FreeLibrary(g->module);
	};

	// First: the menu asks once which game it is in.
	SetEnvironmentVariableW(L"OPTISHADE_TEST_MSFS", L"1");
	run(make("MSFS-2024", "[Install]\r\nCard=nvidia\r\n" + MFG, [&] { auto files = MFG_FILES; files["OptiShade/glass-cockpit-dlss-fix.addon64"] = "test"; files["OptiShade/glass-cockpit-dlss-fix.log"] = "20:59:48 Glass Cockpit DLSS Fix 1.2.0\r\n"; files["OptiShade/glass-cockpit-dlss-fix.ini"] = "[overlay]\r\nenabled=1\r\nline_smoothing=35\r\nmine=kept\r\n[advanced]\r\nglass_strength=100\r\n"; return files; }(), engine_nvidia()), [](Game &g) {
		// GlassFix's own file: what the page writes is in it, limited to the slider, and the rest stays.
		g.settle(3);
		const State start = state_of(g);
		const fs::path ini = g.menu.settings.folder / L"glass-cockpit-dlss-fix.ini";
		g.menu.page = page_cockpit;
		g.settle(20);
		ImGuiID box = 0;
		for (const Item &i : g.items([](const Item &x) { return x.label == "##valuebox"; }))
			if (!box) box = i.id;
		g.click(box, 0.5f);
		g.settle(2);
		ImGui::GetIO().AddInputCharactersUTF8("900");
		g.settle(2);
		ImGui::GetIO().AddKeyEvent(ImGuiKey_Enter, true); g.frame();
		ImGui::GetIO().AddKeyEvent(ImGuiKey_Enter, false); g.settle(3);
		const std::string text = read_file(ini);
		check(text.find("line_smoothing=50") != std::string::npos && text.find("mine=kept") != std::string::npos && text.find("glass_strength=100") != std::string::npos, "GlassFix: a typed number stays within the slider, and the rest of its file is kept");
		put_back(g, start);
	});
	SetEnvironmentVariableW(L"OPTISHADE_TEST_MSFS", nullptr);
	run(make("FPS counter", "[Install]\r\nCard=nvidia\r\n", {}, engine_nvidia()), [](Game &g) {
		const State start = state_of(g);
		Settings s;
		check(monitor::fps_line(s, 72.4, 13.8) == "72 FPS   13.8 ms", "FPS counter: the rate and the frame time");
		s.fpsOnly = true;
		check(monitor::fps_line(s, 72.4, 13.8) == "72 FPS", "FPS only: no frame time");
		s.fpsNumber = true;
		check(monitor::fps_line(s, 72.4, 13.8) == "72", "Number only, with FPS only on: just the number");
		s.fpsOnly = false;
		check(monitor::fps_line(s, 72.4, 13.8) == "72", "Number only: just the number");
		// Generated frames count too, as far as they are known to be shown.
		g.menu.settings.fpsCounter = true;
		const auto each = [&](const char *presented) {
			g_engine.values["fg.presented"] = presented;
			for (const ULONGLONG until = GetTickCount64() + 700; GetTickCount64() < until; Sleep(5))
				g.frame();
			const monitor::Readings &r = monitor::readings();
			return r.fps > 0.0f && std::fabs(r.shownMs * r.shownFps - 1000.0f) < 1.0f ? r.shownFps / r.fps : -1.0f;
		};
		check(std::fabs(each("3.000") - 3.0f) < 0.01f, "FPS counter: three frames shown for each of the game's");
		check(std::fabs(each("0.000") - 1.0f) < 0.01f, "FPS counter: not known, the frames counted");
		each("");
		g_engine.values.erase("fg.presented");
		put_back(g, start);
	});
	run(make("Notices", "[Install]\r\nCard=nvidia\r\n", {}, engine_nvidia()), [](Game &g) {
		const State start = state_of(g);
		const int before = g_toasts;
		g.menu.settings.ownNotices = false;
		g.menu.notice(toast::Kind::info, "by itself");
		check(g_toasts == before, "Notices while you play off: one OptiShade shows by itself stays away");
		g.menu.settings.ownNotices = true;
		g.menu.notice(toast::Kind::info, "by itself");
		check(g_toasts == before + 1, "Notices while you play on: it shows");
		// A newer OptiShade: told once for each version, kept for later while notices are off, and named on Home.
		const auto found = [&](updates::State state, bool notices) {
			g.menu.settings.ownNotices = notices;
			const int had = g_toasts;
			updates::test_result(state);
			g.settle(3);
			return g_toasts - had;
		};
		const auto home = [&] {
			g.menu.page = 0;
			g.menu.open = true;
			g.settle(3);
			g_readText = true; g_text.clear();
			g.frame();
			g_readText = false;
			return g_text;
		};
		check(found({ "1.0.155", "1.0.156", false }, false) == 0, "a newer OptiShade, notices off: not told");
		check(found({ "1.0.155", "1.0.156", false }, true) == 1, "a newer OptiShade: told");
		check(found({ "1.0.155", "1.0.156", false }, true) == 0, "the same one at the next start: not told again");
		check(home().find("Open OptiShade after you play") != std::string::npos, "Home names the newer OptiShade");
		check(found({ "1.0.156", "", true }, true) == 1, "older files in this game: told");
		check(found({ "1.0.156", "", true }, true) == 0, "older files, the next start: not told again");
		check(home().find("press Update for this game in OptiShade") != std::string::npos, "Home names this game's older files");
		check(found({ "1.0.156", "", false }, true) == 0, "all up to date: nothing told");
		check(home().find("press Update for this game in OptiShade") == std::string::npos && home().find("Open OptiShade after you play") == std::string::npos, "all up to date: Home says nothing");
		put_back(g, start);
	});
	run(make("RTX", "[Install]\r\nCard=nvidia\r\n" + MFG, MFG_FILES, engine_nvidia()), [](Game &g) { g.settle(3); pairs(g); workflows(g); drive_frame(g); drive_keys(g); });
	// Microsoft Flight Simulator 2020 as installed (OptiMFG's settings file, nothing reporting): what the menu says when
	// OptiShade's newer frame generation didn't load, read from the text it draws.
	{
		auto files = MFG_FILES;
		files.erase("status.json");
		run(make("MSFS-2020", "[Install]\r\nCard=nvidia\r\n" + MFG, files, with(engine_nvidia(), { { "sl.old", "1" }, { "fg.failed", "1" }, { "fg.shown", "1" } })), [](Game &g) {
			const State start = state_of(g);
			const auto drawn = [&](const char *failed) {
				g_engine.values["fg.failed"] = failed;
				g.menu.settings.windowHeight = 9000.0f;
				g.menu.page = 3;
				g.settle(20);
				g_readText = true; g_text.clear();
				g.frame();
				g_readText = false;
				return g_text;
			};
			const auto has = [](const std::string &text, const char *part) { return text.find(part) != std::string::npos; };
			const std::string bad = drawn("1"), good = drawn("0");
			check(has(bad, "couldn't be loaded when the game started") && has(bad, "OptiMFG didn't start") && !has(bad, "tops out at 2x") && !has(bad, "waiting to start"), "MSFS 2020: the newer frame generation not loading is said, not a limit of 2x");
			check(has(good, "tops out at 2x") && !has(good, "couldn't be loaded"), "MSFS 2020: without that, the game's own older version is named");
			put_back(g, start);
			g.menu.settings.windowHeight = 900.0f;
		});
	}
	run(make("RTX-feed", "[Install]\r\nCard=nvidia\r\n", {}, with(engine_nvidia(), { { "nr.path", "2" }, { "nr.feedWanted", "1" }, { "nr.feedSmoothing", "1" }, { "nr.brightnessMode", "1" }, { "nr.scale", "0.750" }, { "nr.passes", "1" }, { "nr.compare", "2" }, { "nr.coolFirst", "0" }, { "upscaler.name", "" }, { "xp.enabled", "1" }, { "xp.camera", "ok" }, { "xp.depth", "ok" }, { "xp.fit", "ok" }, { "xp.feed", "0" }, { "xp.use", "" }, { "xp.jitter", "0" }, { "xp.fgCamera", "0" }, { "xp.dlaa", "" }, { "xp.fsr", "0" }, { "xp.fsrSeen", "" } })));
	run(make("AMD-XeSS", "[Install]\r\nCard=amd\r\n" + MFG, MFG_FILES, with(engine_nvidia(), { { "card.maker", "AMD" }, { "card.spoof", "1" }, { "upscaler.name", "FSR" }, { "upscaler.fsrVersions", "4.0.2\n3.1.5\n" }, { "fg.route", "xefg" }, { "fg.enabled", "1" }, { "fg.max", "4" }, { "fg.active", "1" }, { "fg.running", "2" } })));
	run(make("RTX-20-30", "[Install]\r\nCard=nvidia\r\n", { { "OptiShade/Plugins/dlssg_sm86.ini", "[FrameGeneration]\r\nMaxGeneratedFrames=3\r\n" } }, engine_nvidia()));
	// The same with the multiplier changed as the game runs.
	run(make("RTX-20-30-live", "[Install]\r\nCard=nvidia\r\n", { { "OptiShade/Plugins/dlssg_sm86.ini", "[FrameGeneration]\r\nMaxGeneratedFrames=3\r\n" } }, with(engine_nvidia(), { { "mfg.max", "4" }, { "mfg.count", "3" }, { "mfg.refused", "0" } })), [](Game &g) {
		const State start = state_of(g);
		const fs::path ini = g.menu.settings.folder / L"Plugins" / L"dlssg_sm86.ini";
		const auto offered = [&] { return GetPrivateProfileIntW(L"FrameGeneration", L"MaxGeneratedFrames", 0, ini.c_str()); };
		const auto state = [&](const char *most, const char *count, const char *shown, const char *refused = "0") {
			g_engine.values["mfg.max"] = most; g_engine.values["mfg.count"] = count; g_engine.values["fg.shown"] = shown; g_engine.values["mfg.refused"] = refused;
		};
		const auto drawn = [&] {
			g.menu.settings.windowHeight = 9000.0f;
			g.menu.page = page_performance;
			g.settle(20);
			g_readText = true; g_text.clear();
			g.frame();
			g_readText = false;
			return g_text;
		};
		const auto has = [](const std::string &text, const char *part) { return text.find(part) != std::string::npos; };
		const auto tile = [&](size_t n) {
			drawn();
			const auto tiles = g.items([](const Item &i) { return i.label == "##tile"; });
			check(tiles.size() == 5, "RTX 20/30: five multipliers");
			if (tiles.size() == 5) g.click(tiles[n].id, 0.5f);
			g.settle(3);
		};
		const FusionLink *link = &g.host.link;
		state("4", "3", "3");
		std::string text = drawn();
		check(has(text, "straight away") && !has(text, "next game start") && !has(text, "next time"), "RTX 20/30: no restart is asked for");
		check(compat_multiplier(g.menu.mfg.status(), link) == 3, "RTX 20/30: the multiplier picked is the one named");
		tile(2);
		check(g_engine.values["mfg.count"] == "4" && offered() == 3, "RTX 20/30: 4x is asked for at once and the file is left alone");
		tile(0);
		check(g_engine.values["mfg.count"] == "2" && offered() == 3, "RTX 20/30: going down never lowers what the engine offers");
		WritePrivateProfileStringW(L"FrameGeneration", L"MaxGeneratedFrames", L"5", ini.c_str());
		tile(4);
		check(g_engine.values["mfg.count"] == "2" && offered() == 5, "RTX 20/30: above the game's own limit can't be picked");
		state("4", "0", "2");
		check(compat_multiplier(g.menu.mfg.status(), link) == 2, "RTX 20/30: with Follow game what is shown is named");
		state("4", "0", "1");
		check(compat_multiplier(g.menu.mfg.status(), link) == 0, "RTX 20/30: with Follow game and nothing shown no multiplier is claimed");
		state("4", "4", "2");
		check(compat_multiplier(g.menu.mfg.status(), link) == 2, "RTX 20/30: what runs is named, not what was picked");
		state("4", "4", "2", "1");
		check(has(drawn(), "didn't take") && compat_multiplier(g.menu.mfg.status(), link) == 2, "RTX 20/30: a multiplier the game didn't take is said");
		state("", "3", "3");
		check(has(drawn(), "next game start"), "RTX 20/30: frame generation on out of reach keeps the old control");
		state("", "3", "1");
		text = drawn();
		check(has(text, "off in the game") && !has(text, "next game start"), "RTX 20/30: before frame generation is on, the game's switch is named");
		WritePrivateProfileStringW(L"FrameGeneration", L"MaxGeneratedFrames", L"1", ini.c_str());
		state("2", "2", "2");
		tile(1);
		check(g_engine.values["mfg.count"] == "3" && offered() == 3, "RTX 20/30: more than the file offers raises it to 4x for the next start");
		check(has(drawn(), "next time you start"), "RTX 20/30: and that one restart is said");
		put_back(g, start);
	});
	// Fusion Engine's own newer NVIDIA frame generation (Microsoft Flight Simulator 2020 on RTX 40 and 50).
	run(make("MSFS-2020-newer", "[Install]\r\nCard=nvidia\r\n" + MFG, MFG_FILES, with(engine_nvidia(), { { "sl.old", "1" }, { "fg.route", "dlssg" }, { "fg.enabled", "1" }, { "fg.multiplier", "4" }, { "fg.max", "6" }, { "fg.active", "1" }, { "fg.running", "4" }, { "fg.shown", "1" }, { "fg.presented", "4.000" } })));
	// The automatic switch: under the multipliers on both pages wherever they change as the game runs, and nowhere else.
	{
		const auto fixed = [&](int multiplier) {
			auto files = MFG_FILES;
			files["control.json"] = "{\"version\":13,\"followGame\":false,\"mode\":\"fixed\",\"multiplier\":" + std::to_string(multiplier) + ",\"dynamicTargetFrameRate\":0}";
			files["status.json"] = "{\"heartbeat\":" + std::to_string(now) + ",\"appliedMode\":\"fixed\",\"appliedMultiplier\":" + std::to_string(multiplier) + ",\"appliedFrameGenerationOn\":true,\"gameFrameGenerationOn\":true,\"safeMaximumMultiplier\":6}";
			return files;
		};
		struct Route { const char *name; std::string install; std::map<std::string, std::string> files, engine; bool there; int multiplier; double game, shown; bool follows = false; };
		const auto nvidia = engine_nvidia();
		const std::string rtx = "[Install]\r\nCard=nvidia\r\n";
		const Route routes[] = {
			{ "OptiMFG 4x", rtx + MFG, fixed(4), with(nvidia, { { "fg.shown", "4" } }), true, 4, 0.25, 1 },
			{ "OptiMFG 4x, not proven", rtx + MFG, fixed(4), with(nvidia, { { "fg.shown", "1" } }), true, 0, 0, 0 },
			{ "OptiMFG, Follow game", rtx + MFG, MFG_FILES, with(nvidia, { { "fg.shown", "2" } }), true, 2, 0.5, 1, true },
			{ "XeSS 3x", rtx + MFG, MFG_FILES, with(nvidia, { { "fg.route", "xefg" }, { "fg.enabled", "1" }, { "fg.max", "4" }, { "fg.active", "1" }, { "fg.running", "3" }, { "fg.shown", "1" } }), true, 3, 1 / 3.0, 1 },
			{ "XeSS off", rtx + MFG, MFG_FILES, with(nvidia, { { "fg.route", "xefg" }, { "fg.enabled", "0" }, { "fg.max", "4" } }), true, 0, 0, 0 },
			{ "newer NVIDIA 4x", rtx + MFG, MFG_FILES, with(nvidia, { { "fg.route", "dlssg" }, { "fg.enabled", "1" }, { "fg.max", "6" }, { "fg.active", "1" }, { "fg.running", "4" }, { "fg.shown", "1" }, { "fg.presented", "3.900" } }), true, 4, 1, 3.9 },
			{ "RTX 20 and 30", rtx, { { "OptiShade/Plugins/dlssg_sm86.ini", "[FrameGeneration]\r\nMaxGeneratedFrames=3\r\n" } }, nvidia, false, 0, 0, 0 },
			{ "2x at most", rtx + MFG, fixed(2), with(nvidia, { { "sl.old", "1" }, { "fg.shown", "2" } }), false, 2, 0.5, 1 },
		};
		for (const Route &route : routes)
			run(make(route.name, route.install, route.files, route.engine), [&](Game &g) {
				const State start = state_of(g);
				check(!g.menu.settings.mfgAdjust, g.name + ": the automatic switch starts off");
				for (const int page : { static_cast<int>(page_home), static_cast<int>(page_performance) })
				{
					g.menu.page = page;
					g.settle(20);
					const size_t switches = g.items([](const Item &i) { return i.label == "##mfgadjust"; }).size();
					check(switches == (route.there ? 1u : 0u), g.name + (route.there ? ": the switch is on page " : ": no switch on page ") + std::to_string(page));
				}
				for (const ULONGLONG until = GetTickCount64() + 700; GetTickCount64() < until; Sleep(5))
					g.frame();
				MfgFrames f;
				const bool known = mfg_frames(g.menu, &g.host.link, f);
				const double counted = monitor::readings().fps;
				check(known == (route.multiplier > 0), g.name + ": what runs is " + (route.multiplier ? "known" : "not guessed"));
				if (route.multiplier)
					check(f.multiplier == route.multiplier && f.followsGame == route.follows && std::fabs(f.gameFps / counted - route.game) < 0.01 && std::fabs(f.shownFps / counted - route.shown) < 0.01, g.name + ": real and shown frames");
				put_back(g, start);
			});
	}
	run(make("V-Sync on", "[Install]\r\nCard=nvidia\r\n" + MFG, MFG_FILES, with(engine_nvidia(), { { "vs.mode", "1" }, { "vs.interval", "2" } })), [](Game &g) {
		const State start = state_of(g);
		const auto drawn = [&] {
			g.menu.settings.windowHeight = 9000.0f;
			g.menu.page = page_performance;
			g.settle(20);
			g_readText = true; g_text.clear();
			g.frame();
			g_readText = false;
			return g_text;
		};
		const auto has = [](const std::string &text, const char *part) { return text.find(part) != std::string::npos; };
		std::string text = drawn();
		check(has(text, "Sync interval") && has(text, "every second refresh") && has(text, "Use 1 while frame generation is on"), "V-Sync on, every second refresh with OptiMFG: said");
		g_engine.values["vs.interval"] = "1";
		check(!has(drawn(), "Use 1 while frame generation is on"), "V-Sync on, every refresh: no warning");
		g_engine.values["vs.mode"] = "2";
		check(!has(drawn(), "Sync interval"), "V-Sync off: no interval to pick");
		g_engine.values["vs.mode"] = "";
		check(!has(drawn(), "Stops the picture tearing"), "Vulkan games shown by Vulkan itself: no V-Sync card");
		put_back(g, start);
		g.menu.settings.windowHeight = 900.0f;
	});
	// The measuring runs turn V-Sync off, or every result would be the screen's refresh rate, and put it back however they end.
	run(make("V-Sync, measuring", "[Install]\r\nCard=nvidia\r\n", {}, with(engine_nvidia(), { { "vs.mode", "1" }, { "fg.route", "xefg" }, { "fg.enabled", "1" }, { "fg.max", "2" }, { "fg.active", "1" }, { "fg.running", "2" } })), [](Game &g) {
		const auto was = kept_engine();
		const auto vsync = [] { return g_engine.values["vs.mode"]; };
		const std::vector<MeasuringRun> RUNS = {
			{ "Measure", [] { perftest::request(perftest::Kind::measure); }, perftest::running, [] { return !perftest::measurements().empty(); }, {}, false },
			{ "Frame generation", [] { perftest::request(perftest::Kind::frames); }, perftest::running, [] { return perftest::frame_result().done; }, [&] { perftest::undo_frames(g.menu, g.host); }, true },
			{ "Best settings", [] { perftest::request(perftest::Kind::best); }, perftest::running, [] { return perftest::best_result().done; }, [&] { perftest::undo_best(g.menu, g.host); }, true },
			{ "Best neural settings", [] { bench::request(bench::Goal::balanced); }, bench::running, [] { return bench::result().done; }, [&] { bench::undo(g.host.link); }, true } };
		for (const auto &r : RUNS)
		{
			const std::string name = std::string("V-Sync, ") + r.name + ": ";
			const char *during = r.off ? "2" : "1";
			r.start();
			g.settle(5);
			check(r.running() && vsync() == during, name + (r.off ? "off while it measures" : "left on, as the player plays"));
			g.menu.open = true;
			g.settle(3);
			check(!r.running() && vsync() == "1", name + "on again when stopped");
			check(kept_engine() == was, name + "and everything else is as it was");
			g_testClock = 20.0;
			r.start();
			g.settle(5);
			bool held = true;
			for (const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(90); r.running() && std::chrono::steady_clock::now() < until;)
			{
				g.frame();
				if (r.running()) held = held && vsync() == during;
			}
			check(!r.running() && r.done(), name + "runs to the end");
			check(held && vsync() == "1", name + "V-Sync held through every step, then as the player had it");
			if (r.undo)
			{
				r.undo();
				check(kept_engine() == was, name + "Undo leaves everything as it was");
			}
			g_testClock = 1.0;
			g.menu.open = true;
			g.settle(3);
		}
		perftest::clear_measurements();
		check(perftest::measurements().empty(), "Measure: Clear these empties the list");
		g.host.link.save();
	});
	run(make("Effects-only", "", {}, {}, false));
	run(make("No-effects", "[Install]\r\nCard=nvidia\r\n", {}, engine_nvidia(), true, false));

	// Every Fusion Engine setting the menu has a control for was reached by a click.
	for (const char *key : { "nr.enabled", "nr.style", "nr.intensity", "nr.structure", "nr.tone", "nr.skinProtection", "nr.night", "nr.scaleAuto", "nr.scale", "nr.coolTarget", "nr.coolFirst", "nr.coolMinFps", "nr.halfRate", "nr.still", "nr.feedSmoothing", "nr.memGuard",
			 "nr.compare", "nr.split", "nr.brightnessMode", "nr.brightness", "nr.colourKept", "nr.detailKept", "nr.highlightGuard", "nr.highlightProtection", "nr.passes", "nr.turns", "nr.beforeUpscale", "gpu.recorder", "fg.enabled", "fg.multiplier", "mfg.count", "upscaler.fsrIndex", "card.spoof",
			 "xp.feed", "xp.fgCamera", "xp.jitter", "xp.fsr", "vs.mode", "vs.interval" })
		if (!shared)
			check(g_engine.everSet.count(key) == 1, std::string("a control changes ") + key);
		else
			std::printf("%s %s\n", g_engine.everSet.count(key) ? "reached" : "not reached", key);

	fs::remove_all(g_base, ec);
	std::printf("%d checks, %d failed\n", checked, failed);
	return failed ? 1 : 0;
}
