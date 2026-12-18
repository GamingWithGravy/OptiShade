// What the menu knows about Image Effects, and what it can ask for. The menu
// never calls the effects runtime directly: everything goes through the
// effects bridge (bridge_client.cpp), served by the OptiShade add-on inside the
// effects runtime (bridge_server.cpp). With no effects runtime in the game,
// available() is false and the Image effects pages say so.
#pragma once

#include <filesystem>
#include <string>
#include <vector>

namespace optishade
{
	struct Technique
	{
		std::string name;     // technique name
		std::string effect;   // effect file, e.g. "Vibrance.fx"
		std::string label;    // shown name
		bool enabled = false;
	};

	// An effect file that failed to compile.
	struct FailedEffect
	{
		std::string effect; // e.g. "Bloom.fx"
		std::string reason; // the first error, as the compiler says it
	};

	// One adjustable setting of an effect, as the Look editor shows it.
	struct EffectSetting
	{
		enum class Kind { flag, real, whole };
		std::string name, label, tooltip, category, uiType;
		Kind kind = Kind::real;
		int components = 1;
		float real[4] = {};
		int whole[4] = {};
		float realMin = 0.0f, realMax = 1.0f, realStep = 0.0f;
		int wholeMin = 0, wholeMax = 10;
		std::vector<std::string> items;   // combo, radio and list choices
	};

	enum class SnapshotState { idle, busy, saved, failed };

	class Effects
	{
	public:
		virtual ~Effects() = default;

		// Snapshot of the effects runtime, refreshed once per frame.
		virtual bool available() const = 0;
		virtual std::filesystem::path current_look() const = 0;
		virtual bool effects_enabled() const = 0;
		virtual bool performance_mode() const = 0;
		virtual const std::vector<Technique> &techniques() const = 0;
		// True while effects are being compiled; none has failed until it was tried.
		virtual bool effects_loading() const = 0;
		virtual const std::vector<FailedEffect> &failed_effects() const = 0;
		// The settings of one effect; asking makes the bridge follow that effect.
		virtual const std::vector<EffectSetting> &settings_of(const std::string &effect) = 0;
		// Latest snapshot result: its sequence number changes each time one finishes.
		virtual SnapshotState snapshot_state() const = 0;
		virtual unsigned int snapshot_sequence() const = 0;
		virtual std::string snapshot_path() const = 0;

		// Requests, carried out by the effects runtime on its own thread.
		virtual void switch_look(const std::filesystem::path &look) = 0;
		virtual void save_look() = 0;
		virtual void save_look_as(const std::filesystem::path &look) = 0;
		virtual void revert_look() = 0;
		virtual void set_effects_enabled(bool on) = 0;
		virtual void set_technique(const Technique &technique, bool on) = 0;
		// The order effects run in: every technique, first to last.
		virtual void reorder(const std::vector<Technique> &order) = 0;
		virtual void set_setting(const std::string &effect, const EffectSetting &setting) = 0;
		virtual void reset_setting(const std::string &effect, const std::string &name) = 0;
		virtual void reload() = 0;
		virtual void set_performance_mode(bool on) = 0;
		virtual void take_snapshot() = 0;
	};
}
