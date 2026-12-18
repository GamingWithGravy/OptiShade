// Effects bridge, menu side (bridge_client.cpp).
#pragma once

#include "bridge_protocol.h"
#include "effects.h"

#include <algorithm>
#include <chrono>
#include <map>

namespace optishade
{
	class BridgeEffects final : public Effects
	{
	public:
		// The bridge may arrive late (the effects runtime loads after Fusion Engine), or never.
		void connect(const OptiShadeEffectsBridge *bridge) { _bridge = bridge && bridge->version == bridge::VERSION ? bridge : nullptr; }
		bool connected() const { return _bridge != nullptr; }
		// Once per frame, before drawing.
		void refresh();

		bool available() const override { return _available; }
		std::filesystem::path current_look() const override { return _look; }
		bool effects_enabled() const override { return _effectsOn; }
		bool performance_mode() const override { return _performance; }
		const std::vector<Technique> &techniques() const override { return _techniques; }
		bool effects_loading() const override { return _loading; }
		const std::vector<FailedEffect> &failed_effects() const override { return _failed; }
		const std::vector<EffectSetting> &settings_of(const std::string &effect) override;
		SnapshotState snapshot_state() const override { return _snapState; }
		unsigned int snapshot_sequence() const override { return _snapSequence; }
		std::string snapshot_path() const override { return _snapPath; }

		void switch_look(const std::filesystem::path &look) override;
		void save_look() override;
		void save_look_as(const std::filesystem::path &look) override;
		void revert_look() override;
		void set_effects_enabled(bool on) override;
		void set_technique(const Technique &technique, bool on) override;
		void reorder(const std::vector<Technique> &order) override;
		void set_setting(const std::string &effect, const EffectSetting &setting) override;
		void reset_setting(const std::string &effect, const std::string &name) override;
		void reload() override;
		void set_performance_mode(bool on) override;
		void take_snapshot() override;

	private:
		struct Pending { std::string effect; EffectSetting value; std::chrono::steady_clock::time_point at; };

		void parse(const std::string &text);
		void send(const std::string &line);

		const OptiShadeEffectsBridge *_bridge = nullptr;
		std::vector<char> _buffer;
		bool _available = false;
		std::filesystem::path _look;
		bool _effectsOn = true;
		bool _performance = false;
		std::vector<Technique> _techniques;
		std::vector<FailedEffect> _failed;
		bool _loading = false;
		std::vector<EffectSetting> _settings;
		std::string _settingsEffect;
		std::string _watchRequested;
		std::map<std::string, Pending> _pending;
		SnapshotState _snapState = SnapshotState::idle;
		unsigned int _snapSequence = 0;
		std::string _snapPath;
	};
}
