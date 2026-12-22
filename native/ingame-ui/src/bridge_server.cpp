// Effects bridge, served by the OptiShade add-on inside the effects runtime.
// Commands from the menu are queued and carried out on the runtime's thread at
// the start of its overlay callback; the snapshot is rebuilt right after.
#include "bridge_server.h"
#include "bridge_protocol.h"

#include <reshade.hpp>

#include <algorithm>
#include <cstring>
#include <deque>
#include <filesystem>
#include <mutex>
#include <string>
#include <vector>

namespace optishade::bridge
{
	namespace
	{
		using reshade::api::effect_runtime;
		using reshade::api::effect_technique;
		using reshade::api::effect_uniform_variable;
		using reshade::api::format;

		using LookCall = bool (*)(effect_runtime *, const char *);

		std::mutex g_lock;
		std::deque<std::string> g_commands;
		std::string g_snapshot;
		std::string g_watched;

		// What was done to the screen's effects and waits for the headset's, while there is a headset.
		std::deque<std::string> g_forHeadset;
		std::string g_look; // the screen's look now
		bool g_effectsOn = true;
		int g_feed = -1; // the neural feed's effect on the screen: none, off, on
		ULONGLONG g_headsetAt = 0;

		// Snapshot results arrive on the runtime's worker thread.
		std::mutex g_snapLock;
		std::string g_snapState = "idle";
		unsigned int g_snapSequence = 0;
		std::string g_snapPath;

		std::string annotation(effect_runtime *rt, effect_uniform_variable v, const char *name)
		{
			char value[1024] = {};
			size_t size = sizeof(value);
			return rt->get_annotation_string_from_uniform_variable(v, name, value, &size) ? std::string(value, strnlen(value, sizeof(value))) : std::string();
		}

		std::string items_of(effect_runtime *rt, effect_uniform_variable v)
		{
			char value[4096] = {};
			size_t size = sizeof(value);
			std::string joined;
			if (!rt->get_annotation_string_from_uniform_variable(v, "ui_items", value, &size))
				return joined;
			for (size_t at = 0; at < size && value[at];)
			{
				const std::string item(value + at);
				if (!joined.empty())
					joined += ITEM;
				joined += clean_item(item);
				at += item.size() + 1;
			}
			return joined;
		}

		effect_technique find_technique(effect_runtime *rt, const std::string &effect, const std::string &name)
		{
			effect_technique found = { 0 };
			rt->enumerate_techniques(effect.c_str(), [&](effect_runtime *r, effect_technique t) {
				char n[256] = {};
				r->get_technique_name(t, n);
				if (name == n)
					found = t;
			});
			return found;
		}

		std::vector<float> floats(const std::string &text)
		{
			std::vector<float> values;
			for (const auto &part : split(text, ','))
				values.push_back(std::strtof(part.c_str(), nullptr));
			return values;
		}

		void apply(effect_runtime *rt, const std::string &line)
		{
			const auto f = split(line, FIELD);
			const std::string &op = f[0];
			if (op == "switch" && f.size() > 1)
			{
				// OptiShade's effects runtime leaves the look before as it was saved; another one saves it first.
				if (const auto own = reinterpret_cast<LookCall>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeSwitchLook")))
					own(rt, f[1].c_str());
				else
					rt->set_current_preset_path(f[1].c_str());
			}
			else if (op == "save")
				rt->save_current_preset();
			else if (op == "saveas" && f.size() > 1)
			{
				if (const auto own = reinterpret_cast<LookCall>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeSaveLookAs")))
					own(rt, f[1].c_str());
				else
				{
					// Another effects runtime: what is on is saved to the look it has, and a copy of that is the new one.
					char now[1024] = {};
					rt->get_current_preset_path(now);
					rt->save_current_preset();
					std::error_code ec;
					if (now[0] && std::filesystem::copy_file(std::filesystem::u8path(now), std::filesystem::u8path(f[1]), ec))
						rt->set_current_preset_path(f[1].c_str());
				}
			}
			else if (op == "revert")
			{
				char path[1024] = {};
				rt->get_current_preset_path(path);
				if (path[0])
					rt->set_current_preset_path(path);
			}
			else if (op == "effects" && f.size() > 1)
				rt->set_effects_state(f[1] == "1");
			else if (op == "tech" && f.size() > 3)
			{
				if (const effect_technique t = find_technique(rt, f[1], f[2]); t.handle)
					rt->set_technique_state(t, f[3] == "1");
			}
			else if (op == "order")
			{
				// The techniques named first, in that order, then any others (hidden ones) as they were.
				std::vector<effect_technique> order;
				for (size_t i = 1; i + 1 < f.size(); i += 2)
					if (const effect_technique t = find_technique(rt, f[i], f[i + 1]); t.handle)
						order.push_back(t);
				rt->enumerate_techniques(nullptr, [&](effect_runtime *, effect_technique t) {
					if (std::none_of(order.begin(), order.end(), [&](const effect_technique &o) { return o.handle == t.handle; }))
						order.push_back(t);
				});
				if (!order.empty())
					rt->reorder_techniques(order.size(), order.data());
			}
			else if (op == "watch" && f.size() > 1)
				g_watched = f[1];
			else if ((op == "setf" || op == "seti" || op == "setb") && f.size() > 3)
			{
				const effect_uniform_variable v = rt->find_uniform_variable(f[1].c_str(), f[2].c_str());
				if (!v.handle)
					return;
				const std::vector<float> values = floats(f[3]);
				if (op == "setf")
					rt->set_uniform_value_float(v, values.data(), values.size());
				else if (op == "seti")
				{
					std::vector<int> ints;
					for (float x : values) ints.push_back(static_cast<int>(x));
					rt->set_uniform_value_int(v, ints.data(), ints.size());
				}
				else
				{
					const bool on = !values.empty() && values[0] != 0.0f;
					rt->set_uniform_value_bool(v, &on, 1);
				}
			}
			else if (op == "reset" && f.size() > 2)
			{
				if (const effect_uniform_variable v = rt->find_uniform_variable(f[1].c_str(), f[2].c_str()); v.handle)
					rt->reset_uniform_value(v);
			}
			else if (op == "reload")
				rt->reload_effect_next_frame(nullptr);
			else if (op == "perf" && f.size() > 1)
			{
				reshade::set_config_value(rt, "GENERAL", "PerformanceMode", f[1] == "1");
				rt->reload_effect_next_frame(nullptr);
			}
			else if (op == "snapshot")
			{
				{
					const std::lock_guard<std::mutex> lock(g_snapLock);
					g_snapState = "busy";
				}
				rt->save_screenshot();
			}
		}

		// The effects that failed to compile, from OptiShade's effects runtime; another one doesn't say.
		void add_failed(effect_runtime *rt, std::string &out)
		{
			using Failed = int (*)(effect_runtime *, char *, int);
			static const Failed ask = reinterpret_cast<Failed>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeFailedEffects"));
			if (!ask)
				return;
			static std::string text(4096, '\0');
			int length = ask(rt, text.data(), static_cast<int>(text.size()));
			if (length >= static_cast<int>(text.size()) && length < 1024 * 1024)
			{
				text.resize(static_cast<size_t>(length) + 1024);
				length = ask(rt, text.data(), static_cast<int>(text.size()));
			}
			const auto lines = split(std::string(text.data(), strnlen(text.data(), text.size())), '\n');
			if (lines.empty() || lines[0].empty())
				return;
			out += record("state", lines[0]);
			for (size_t i = 1; i < lines.size(); ++i)
				if (const auto f = split(lines[i], FIELD); !f[0].empty())
					out += record("failed", f[0], f.size() > 1 ? f[1] : std::string());
		}

		std::string join_values(const float *values, int count)
		{
			std::string text;
			for (int i = 0; i < count; ++i)
			{
				if (i) text += ',';
				text += std::to_string(values[i]);
			}
			return text;
		}

		std::string build(effect_runtime *rt)
		{
			std::string out;
			char path[1024] = {};
			rt->get_current_preset_path(path);
			out += record("look", path);
			out += record("effects", rt->get_effects_state() ? "1" : "0");
			bool perf = false;
			reshade::get_config_value(rt, "GENERAL", "PerformanceMode", perf);
			out += record("perf", perf ? "1" : "0");
			{
				const std::lock_guard<std::mutex> lock(g_snapLock);
				out += record("snap", g_snapState, std::to_string(g_snapSequence), g_snapPath);
			}

			rt->enumerate_techniques(nullptr, [&](effect_runtime *r, effect_technique t) {
				bool hidden = false;
				r->get_annotation_bool_from_technique(t, "hidden", &hidden, 1);
				if (hidden)
					return;
				char name[256] = {}, effect[256] = {}, label[256] = {};
				r->get_technique_name(t, name);
				r->get_technique_effect_name(t, effect);
				size_t size = sizeof(label);
				if (!r->get_annotation_string_from_technique(t, "ui_label", label, &size))
					std::strncpy(label, name, sizeof(label) - 1);
				out += record("tech", effect, name, label, r->get_technique_state(t) ? "1" : "0");
			});

			add_failed(rt, out);

			if (g_watched.empty())
				return out;
			out += record("watch", g_watched);
			rt->enumerate_uniform_variables(g_watched.c_str(), [&](effect_runtime *r, effect_uniform_variable v) {
				bool hidden = false;
				r->get_annotation_bool_from_uniform_variable(v, "hidden", &hidden, 1);
				char source[64] = {};
				size_t size = sizeof(source);
				// Values with a "source" are filled in by the runtime (timers, keys), not by the user.
				if (hidden || r->get_annotation_string_from_uniform_variable(v, "source", source, &size))
					return;
				format base = format::unknown;
				uint32_t rows = 0, columns = 0, arrayLength = 0;
				r->get_uniform_variable_type(v, &base, &rows, &columns, &arrayLength);
				const uint32_t components = std::max(1u, rows * std::max(1u, columns));
				if (arrayLength > 1 || components > 4)
					return; // matrices and arrays aren't settings
				char name[256] = {};
				r->get_uniform_variable_name(v, name);
				std::string label = annotation(r, v, "ui_label");
				if (label.empty()) label = name;
				std::string kind, values, minimum, maximum, step;
				if (base == format::r32_typeless)
				{
					bool on = false;
					r->get_uniform_value_bool(v, &on, 1);
					kind = "b"; values = on ? "1" : "0"; minimum = "0"; maximum = "1"; step = "0";
				}
				else if (base == format::r32_float)
				{
					float vs[4] = {}, mn = 0.0f, mx = 1.0f, st = 0.0f;
					r->get_uniform_value_float(v, vs, components);
					r->get_annotation_float_from_uniform_variable(v, "ui_min", &mn, 1);
					r->get_annotation_float_from_uniform_variable(v, "ui_max", &mx, 1);
					r->get_annotation_float_from_uniform_variable(v, "ui_step", &st, 1);
					kind = "f"; values = join_values(vs, static_cast<int>(components));
					minimum = std::to_string(mn); maximum = std::to_string(mx); step = std::to_string(st);
				}
				else
				{
					int vs[4] = {}, mn = 0, mx = 10;
					r->get_uniform_value_int(v, vs, components);
					r->get_annotation_int_from_uniform_variable(v, "ui_min", &mn, 1);
					r->get_annotation_int_from_uniform_variable(v, "ui_max", &mx, 1);
					float as[4] = {};
					for (uint32_t i = 0; i < components; ++i) as[i] = static_cast<float>(vs[i]);
					kind = "i"; values = join_values(as, static_cast<int>(components));
					minimum = std::to_string(mn); maximum = std::to_string(mx); step = "1";
				}
				out += record("set", name, label, annotation(r, v, "ui_tooltip"), annotation(r, v, "ui_category"), annotation(r, v, "ui_type"),
					kind, std::to_string(components), values, minimum, maximum, step, items_of(r, v));
			});
			return out;
		}

		int __cdecl read(char *out, int capacity)
		{
			const std::lock_guard<std::mutex> lock(g_lock);
			const int length = static_cast<int>(g_snapshot.size());
			if (out && capacity > 0)
			{
				const int n = std::min(length, capacity - 1);
				std::memcpy(out, g_snapshot.data(), n);
				out[n] = '\0';
			}
			return length;
		}

		void __cdecl post(const char *command)
		{
			if (!command || !*command)
				return;
			const std::lock_guard<std::mutex> lock(g_lock);
			if (g_commands.size() < 512)
				g_commands.emplace_back(command);
		}

		// The neural feed's effect: -1 none, 0 off, 1 on.
		int feed_state(effect_runtime *rt)
		{
			const effect_technique t = find_technique(rt, "DLSS5_Feed.fx", "DLSS5_Feed");
			return t.handle ? rt->get_technique_state(t) ? 1 : 0 : -1;
		}

		void set_feed(effect_runtime *rt, bool on)
		{
			const effect_technique t = find_technique(rt, "DLSS5_Feed.fx", "DLSS5_Feed");
			if (!t.handle)
				return;
			if (rt->get_technique_state(t) != on)
				rt->set_technique_state(t, on);
			std::vector<effect_technique> order = { t };
			bool first = true, seen = false;
			rt->enumerate_techniques(nullptr, [&](effect_runtime *, effect_technique other) {
				if (!seen)
					first = other.handle == t.handle;
				seen = true;
				if (other.handle != t.handle)
					order.push_back(other);
			});
			if (on && !first)
				rt->reorder_techniques(order.size(), order.data());
		}

		const OptiShadeEffectsBridge g_bridge = { VERSION, read, post };
	}

	void serve(effect_runtime *runtime)
	{
		std::deque<std::string> commands;
		{
			const std::lock_guard<std::mutex> lock(g_lock);
			commands.swap(g_commands);
		}
		for (const auto &command : commands)
			apply(runtime, command);
		std::string snapshot = build(runtime);
		char look[1024] = {};
		runtime->get_current_preset_path(look);
		const std::lock_guard<std::mutex> lock(g_lock);
		g_look = look;
		g_effectsOn = runtime->get_effects_state();
		g_feed = feed_state(runtime);
		if (GetTickCount64() - g_headsetAt < 2000)
			for (const auto &command : commands)
				if (g_forHeadset.size() < 512)
					g_forHeadset.push_back(command);
		g_snapshot.swap(snapshot);
	}

	void serve_headset(effect_runtime *runtime)
	{
		int feed = -1;
		std::deque<std::string> commands;
		std::string look;
		bool on = true, first = false;
		{
			const std::lock_guard<std::mutex> lock(g_lock);
			const ULONGLONG now = GetTickCount64();
			first = now - g_headsetAt >= 2000;
			g_headsetAt = now;
			commands.swap(g_forHeadset);
			look = g_look;
			on = g_effectsOn;
			feed = g_feed;
		}
		const auto show = [&](const std::string &path) {
			if (const auto own = reinterpret_cast<LookCall>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeSwitchLook")))
				own(runtime, path.c_str());
			else
				runtime->set_current_preset_path(path.c_str());
		};
		char now[1024] = {};
		runtime->get_current_preset_path(now);
		if (first && !look.empty() && look != now)
			show(look);
		if (runtime->get_effects_state() != on)
			runtime->set_effects_state(on);
		// Neural rendering's effect isn't part of a look: it follows the screen's, and comes first here too.
		static ULONGLONG fed = 0;
		if (feed >= 0 && GetTickCount64() - fed > 500)
		{
			fed = GetTickCount64();
			set_feed(runtime, feed == 1);
		}
		for (const auto &command : commands)
		{
			const auto f = split(command, FIELD);
			// Saving, snapshots and what the menu looks at belong to the screen's.
			if (f[0] == "save" || f[0] == "snapshot" || f[0] == "watch" || f[0] == "perf")
				continue;
			if (f[0] == "saveas")
			{
				if (f.size() > 1)
					show(f[1]);
				continue;
			}
			apply(runtime, command);
		}
	}

	namespace
	{
		// Held while the effects run early, so a runtime is never let go of under render_now (recursive: the runtime's own
		// events can arrive on the thread that holds it).
		std::recursive_mutex g_ownerLock;
		effect_runtime *g_owner = nullptr;
		ULONGLONG g_ownerAt = 0;
		unsigned long long g_ownerArea = 0;
		bool g_saidOthers = false;

		unsigned long long area_of(effect_runtime *runtime)
		{
			uint32_t width = 0, height = 0;
			runtime->get_screenshot_width_and_height(&width, &height);
			return static_cast<unsigned long long>(width) * height;
		}

		// Another screen picture: the main one's look and on/off, or nothing on a much smaller window.
		void follow(effect_runtime *runtime, bool small)
		{
			if (small)
			{
				if (runtime->get_effects_state())
					runtime->set_effects_state(false);
				return;
			}
			std::string look;
			bool on = true;
			{
				const std::lock_guard<std::mutex> lock(g_lock);
				look = g_look;
				on = g_effectsOn;
			}
			char now[1024] = {};
			runtime->get_current_preset_path(now);
			if (!look.empty() && look != now)
			{
				if (const auto own = reinterpret_cast<LookCall>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeSwitchLook")))
					own(runtime, look.c_str());
				else
					runtime->set_current_preset_path(look.c_str());
			}
			if (runtime->get_effects_state() != on)
				runtime->set_effects_state(on);
		}
	}

	bool serve_screen(effect_runtime *runtime)
	{
		const ULONGLONG now = GetTickCount64();
		const unsigned long long area = area_of(runtime);
		bool owner = false, say = false;
		unsigned long long ownerArea = 0;
		{
			const std::lock_guard<std::recursive_mutex> lock(g_ownerLock);
			// The owner keeps it while it draws; a larger picture, or any once the owner has stopped, takes over.
			if (g_owner == runtime || g_owner == nullptr || now - g_ownerAt > 1000 || area > g_ownerArea)
			{
				g_owner = runtime;
				g_ownerAt = now;
				g_ownerArea = area;
				owner = true;
			}
			else if (!g_saidOthers)
			{
				g_saidOthers = say = true;
			}
			ownerArea = g_ownerArea;
		}
		if (say)
			reshade::log::message(reshade::log::level::warning,
				"OptiShade: the effects are on more than one picture of this game (extra windows); the menu follows the largest, "
				"a window about its size shows the same look, a much smaller one none.");
		if (owner)
			serve(runtime);
		else
			follow(runtime, area * 4 < ownerArea);
		return owner;
	}

	void on_snapshot_saved(const char *path)
	{
		const std::lock_guard<std::mutex> lock(g_snapLock);
		// Only snapshots OptiShade asked for count.
		if (g_snapState != "busy")
			return;
		g_snapState = path && *path ? "saved" : "failed";
		g_snapPath = path ? path : "";
		++g_snapSequence;
	}

	const OptiShadeEffectsBridge *bridge() { return &g_bridge; }

	// The effects run before Fusion Engine draws the OptiShade menu and readouts over the picture, the way the menu
	// always sat over the effects: an effect that gathers frames (long exposure, motion blur) never takes the menu in.
	// The runtime then skips its own run at present for that frame.
	namespace
	{
		struct EarlyViews
		{
			uint64_t resource = 0;
			reshade::api::device *device = nullptr;
			reshade::api::resource_view rtv = { 0 }, srgb = { 0 };
		};
		std::mutex g_earlyLock;
		std::vector<EarlyViews> g_early;
	}

	void drop_early_views()
	{
		const std::lock_guard<std::mutex> lock(g_earlyLock);
		for (const EarlyViews &views : g_early)
		{
			views.device->destroy_resource_view(views.rtv);
			if (views.srgb.handle != views.rtv.handle)
				views.device->destroy_resource_view(views.srgb);
		}
		g_early.clear();
	}

	void forget_runtime(reshade::api::effect_runtime *runtime)
	{
		const std::lock_guard<std::recursive_mutex> lock(g_ownerLock);
		if (g_owner == runtime)
		{
			g_owner = nullptr;
			g_ownerArea = 0;
		}
	}

	int render_now()
	{
		using namespace reshade::api;
		// The runtime is let go of when its swap chain goes (frame generation swaps the game's swap chain, an RTX 3080 Ti
		// in Microsoft Flight Simulator 2024 crashed here on a runtime already gone): the lock holds it for this run.
		const std::lock_guard<std::recursive_mutex> ownerLock(g_ownerLock);
		if (g_owner == nullptr || GetTickCount64() - g_ownerAt > 1000)
			return 0;
		effect_runtime *const runtime = g_owner;
		device *const dev = runtime->get_device();
		command_queue *const queue = runtime->get_command_queue();
		// DirectX 11 and 12: the runtime's queue is the picture's own (in DirectX 11 the game's immediate context, whose
		// state the runtime keeps and puts back around its effects when they run outside its present).
		if (dev == nullptr || queue == nullptr || (dev->get_api() != device_api::d3d12 && dev->get_api() != device_api::d3d11) || runtime->get_back_buffer_count() == 0)
			return 0;
		const resource back = runtime->get_current_back_buffer();
		const resource_desc desc = dev->get_resource_desc(back);
		if (desc.type != resource_type::texture_2d || desc.texture.samples > 1)
			return 0;
		EarlyViews views;
		{
			const std::lock_guard<std::mutex> lock(g_earlyLock);
			for (const EarlyViews &known : g_early)
				if (known.resource == back.handle && known.device == dev)
					views = known;
			if (views.resource == 0)
			{
				views.resource = back.handle;
				views.device = dev;
				if (!dev->create_resource_view(back, resource_usage::render_target, resource_view_desc(format_to_default_typed(desc.texture.format, 0)), &views.rtv))
					return 0;
				if (!dev->create_resource_view(back, resource_usage::render_target, resource_view_desc(format_to_default_typed(desc.texture.format, 1)), &views.srgb))
					views.srgb = views.rtv;
				g_early.push_back(views);
			}
		}
		command_list *const cmd = queue->get_immediate_command_list();
		cmd->barrier(back, resource_usage::present, resource_usage::render_target);
		runtime->render_effects(cmd, views.rtv, views.srgb);
		cmd->barrier(back, resource_usage::render_target, resource_usage::present);
		queue->flush_immediate_command_list();
		return 1;
	}
}

// Fusion Engine, just before it draws the OptiShade menu or readouts: the effects now. 1 when they ran here.
extern "C" __declspec(dllexport) int OptiShadeEffects_RenderNow()
{
	return optishade::bridge::render_now();
}

extern "C" __declspec(dllexport) const OptiShadeEffectsBridge *OptiShadeEffects_Bridge()
{
	return optishade::bridge::bridge();
}
