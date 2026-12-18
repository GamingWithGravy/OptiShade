// Effects bridge, menu side: the menu's Effects, read from the add-on's snapshot.
#include "bridge_client.h"

#include <chrono>
#include <cstdlib>

namespace optishade
{
	using namespace bridge;

	namespace
	{
		std::string join(const float *values, int count)
		{
			std::string text;
			for (int i = 0; i < count; ++i)
			{
				if (i) text += ',';
				text += std::to_string(values[i]);
			}
			return text;
		}

		bool same(const EffectSetting &a, const EffectSetting &b)
		{
			for (int i = 0; i < a.components && i < 4; ++i)
			{
				if (a.kind == EffectSetting::Kind::real ? std::abs(a.real[i] - b.real[i]) > 1e-4f : a.whole[i] != b.whole[i])
					return false;
			}
			return true;
		}
	}

	void BridgeEffects::refresh()
	{
		if (!_bridge)
		{
			_available = false;
			return;
		}
		const int length = _bridge->read(nullptr, 0);
		_buffer.assign(static_cast<size_t>(length) + 1, '\0');
		_bridge->read(_buffer.data(), static_cast<int>(_buffer.size()));
		parse(std::string(_buffer.data(), static_cast<size_t>(length)));
		_available = length > 0;
	}

	void BridgeEffects::parse(const std::string &text)
	{
		_techniques.clear();
		_settings.clear();
		_failed.clear();
		_loading = false;
		std::string watched;
		for (const std::string &line : split(text, '\n'))
		{
			if (line.empty())
				continue;
			const auto f = split(line, FIELD);
			const std::string &kind = f[0];
			if (kind == "look" && f.size() > 1)
				_look = std::filesystem::u8path(f[1]);
			else if (kind == "effects" && f.size() > 1)
				_effectsOn = f[1] == "1";
			else if (kind == "perf" && f.size() > 1)
				_performance = f[1] == "1";
			else if (kind == "snap" && f.size() > 3)
			{
				_snapState = f[1] == "busy" ? SnapshotState::busy : f[1] == "saved" ? SnapshotState::saved : f[1] == "failed" ? SnapshotState::failed : SnapshotState::idle;
				_snapSequence = static_cast<unsigned int>(std::strtoul(f[2].c_str(), nullptr, 10));
				_snapPath = f[3];
			}
			else if (kind == "tech" && f.size() > 4)
				_techniques.push_back({ f[2], f[1], f[3], f[4] == "1" });
			else if (kind == "state" && f.size() > 1)
				_loading = f[1] == "loading";
			else if (kind == "failed" && f.size() > 2)
				_failed.push_back({ f[1], f[2] });
			else if (kind == "watch" && f.size() > 1)
				watched = f[1];
			else if (kind == "set" && f.size() > 12)
			{
				EffectSetting s;
				s.name = f[1]; s.label = f[2]; s.tooltip = f[3]; s.category = f[4]; s.uiType = f[5];
				s.kind = f[6] == "b" ? EffectSetting::Kind::flag : f[6] == "i" ? EffectSetting::Kind::whole : EffectSetting::Kind::real;
				s.components = std::clamp(std::atoi(f[7].c_str()), 1, 4);
				const auto values = split(f[8], ',');
				for (int i = 0; i < s.components && i < static_cast<int>(values.size()); ++i)
				{
					s.real[i] = std::strtof(values[i].c_str(), nullptr);
					s.whole[i] = static_cast<int>(std::lround(s.real[i]));
				}
				s.realMin = std::strtof(f[9].c_str(), nullptr);
				s.realMax = std::strtof(f[10].c_str(), nullptr);
				s.realStep = std::strtof(f[11].c_str(), nullptr);
				s.wholeMin = std::atoi(f[9].c_str());
				s.wholeMax = std::atoi(f[10].c_str());
				if (!f[12].empty())
					s.items = split(f[12], ITEM);
				_settings.push_back(std::move(s));
			}
		}
		_settingsEffect = watched;

		// Values the menu just changed win until the runtime reports them back (or a second passes).
		const auto now = std::chrono::steady_clock::now();
		for (auto it = _pending.begin(); it != _pending.end();)
		{
			bool done = now - it->second.at > std::chrono::seconds(1) || it->second.effect != _settingsEffect;
			for (EffectSetting &s : _settings)
			{
				if (s.name != it->first || done)
					continue;
				if (same(s, it->second.value))
					done = true;
				else
					s = it->second.value;
			}
			it = done ? _pending.erase(it) : std::next(it);
		}
	}

	const std::vector<EffectSetting> &BridgeEffects::settings_of(const std::string &effect)
	{
		if (effect != _watchRequested)
		{
			_watchRequested = effect;
			send(record("watch", effect));
		}
		static const std::vector<EffectSetting> none;
		return effect == _settingsEffect ? _settings : none;
	}

	void BridgeEffects::send(const std::string &line)
	{
		if (!_bridge)
			return;
		std::string command = line;
		if (!command.empty() && command.back() == '\n')
			command.pop_back();
		_bridge->post(command.c_str());
	}

	void BridgeEffects::switch_look(const std::filesystem::path &look) { _look = look; send(record("switch", look.u8string())); }
	void BridgeEffects::save_look() { send(record("save")); }
	void BridgeEffects::save_look_as(const std::filesystem::path &look) { _look = look; send(record("saveas", look.u8string())); }
	void BridgeEffects::revert_look() { send(record("revert")); }
	void BridgeEffects::set_effects_enabled(bool on) { _effectsOn = on; send(record("effects", on ? "1" : "0")); }
	void BridgeEffects::reload() { send(record("reload")); }
	void BridgeEffects::set_performance_mode(bool on) { _performance = on; send(record("perf", on ? "1" : "0")); }
	void BridgeEffects::take_snapshot() { _snapState = SnapshotState::busy; send(record("snapshot")); }

	void BridgeEffects::set_technique(const Technique &technique, bool on)
	{
		for (Technique &t : _techniques)
			if (t.name == technique.name && t.effect == technique.effect)
				t.enabled = on;
		send(record("tech", technique.effect, technique.name, on ? "1" : "0"));
	}

	void BridgeEffects::reorder(const std::vector<Technique> &order)
	{
		_techniques = order;
		// "order", then effect and technique name pairs.
		std::string line = "order";
		for (const Technique &t : order)
			line += std::string(1, bridge::FIELD) + bridge::clean(t.effect) + bridge::FIELD + bridge::clean(t.name);
		send(line + "\n");
	}

	void BridgeEffects::set_setting(const std::string &effect, const EffectSetting &setting)
	{
		const char *op = setting.kind == EffectSetting::Kind::flag ? "setb" : setting.kind == EffectSetting::Kind::whole ? "seti" : "setf";
		float values[4] = {};
		for (int i = 0; i < setting.components && i < 4; ++i)
			values[i] = setting.kind == EffectSetting::Kind::real ? setting.real[i] : static_cast<float>(setting.whole[i]);
		send(record(op, effect, setting.name, join(values, setting.components)));
		_pending[setting.name] = { effect, setting, std::chrono::steady_clock::now() };
	}

	void BridgeEffects::reset_setting(const std::string &effect, const std::string &name)
	{
		_pending.erase(name);
		send(record("reset", effect, name));
	}
}
