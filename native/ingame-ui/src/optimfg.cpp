#include "optimfg.h"
#include "flat_json.h"
#include "i18n.h"

#include <Windows.h>
#include <fstream>
#include <sstream>

namespace optishade
{
	namespace
	{
		bool read_text(const std::filesystem::path &path, std::string &text)
		{
			std::ifstream file(path, std::ios::binary);
			if (!file)
				return false;
			std::ostringstream buffer;
			buffer << file.rdbuf();
			text = buffer.str();
			return true;
		}

		bool write_text_atomic(const std::filesystem::path &path, const std::string &text)
		{
			const std::filesystem::path temp = path.wstring() + L".optishade.tmp";
			{
				std::ofstream file(temp, std::ios::binary | std::ios::trunc);
				if (!file)
					return false;
				file << text;
				if (!file)
					return false;
			}
			return MoveFileExW(temp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) != FALSE;
		}

		std::wstring ini_string(const std::filesystem::path &ini, const wchar_t *section, const wchar_t *key)
		{
			wchar_t buffer[260] = {};
			GetPrivateProfileStringW(section, key, L"", buffer, static_cast<DWORD>(std::size(buffer)), ini.c_str());
			return buffer;
		}
	}

	void MfgLink::init(const Settings &settings)
	{
		_compatIni = settings.folder / L"Plugins" / L"dlssg_sm86.ini";
		_unlocker = settings.folder / L"Plugins" / L"OptiMFG.asi";
		const std::wstring control = ini_string(settings.ini, L"OptiMFG", L"ControlFile");
		const std::wstring status = ini_string(settings.ini, L"OptiMFG", L"StatusFile");
		// Only a plain file name beside the game EXE is accepted.
		const auto safe = [](const std::wstring &name) { return !name.empty() && name.find_first_of(L"\\/:") == std::wstring::npos; };
		if (safe(control) && safe(status))
		{
			_controlPath = settings.exeDir / control;
			_statusPath = settings.exeDir / status;
		}
		read();
	}

	const MfgStatus &MfgLink::status()
	{
		if (std::chrono::steady_clock::now() - _lastRead > std::chrono::milliseconds(500))
			read();
		return _status;
	}

	void MfgLink::read()
	{
		_lastRead = std::chrono::steady_clock::now();
		const MfgMode keepMode = _status.requestedMode;
		const unsigned int keepMultiplier = _status.requestedMultiplier;
		const unsigned int keepTarget = _status.dynamicTarget;
		_status = MfgStatus{};
		_status.requestedMode = keepMode;
		_status.requestedMultiplier = keepMultiplier;
		_status.dynamicTarget = keepTarget;
		// RTX 20 and 30: OptiMFG's engine there is the community package, decided by what is installed (its settings, and
		// not the RTX 40/50 engine), whatever control file a menu action left behind (one showed "OptiMFG waiting to start").
		if (compat_installed())
		{
			_status.installed = true;
			_status.compat = true;
			_status.compatFrames = GetPrivateProfileIntW(L"FrameGeneration", L"MaxGeneratedFrames", 3, _compatIni.c_str());
			return;
		}
		if (_controlPath.empty() || !std::filesystem::exists(_controlPath))
			return;
		_status.installed = true;

		// What OptiShade (or the runtime's defaults) asked for.
		std::string text;
		FlatJson control;
		if (read_text(_controlPath, text) && control.parse(text))
		{
			const std::string mode = control.string("mode").value_or(control.boolean("followGame").value_or(true) ? "follow" : "fixed");
			_status.requestedMode = mode == "dynamic" ? MfgMode::dynamic : mode == "fixed" ? MfgMode::fixed : MfgMode::follow;
			_status.requestedMultiplier = static_cast<unsigned int>(control.integer("multiplier").value_or(2));
			_status.dynamicTarget = static_cast<unsigned int>(control.integer("dynamicTargetFrameRate").value_or(0));
		}

		// What the runtime reports.
		FlatJson status;
		std::error_code ec;
		if (!read_text(_statusPath, text) || !status.parse(text))
			return;
		_status.reporting = true;
		// OptiMFG writes its status when something changes and on a heartbeat about once a
		// minute, so "fresh" follows the heartbeat (seconds since 1970), not the file's age.
		const long long heartbeat = status.integer("heartbeat").value_or(0);
		const long long now = static_cast<long long>(std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count());
		if (heartbeat > 0)
		{
			_status.ageMs = (now - heartbeat) * 1000;
			_status.fresh = _status.ageMs >= -5000 && _status.ageMs < 150000;
		}
		else
		{
			const auto written = std::filesystem::last_write_time(_statusPath, ec);
			if (!ec)
			{
				const auto age = std::filesystem::file_time_type::clock::now() - written;
				_status.ageMs = std::chrono::duration_cast<std::chrono::milliseconds>(age).count();
				_status.fresh = _status.ageMs >= 0 && _status.ageMs < 150000;
			}
		}
		_status.appliedMode = status.string("appliedMode").value_or(status.string("mode").value_or(""));
		_status.appliedMultiplier = static_cast<unsigned int>(status.integer("appliedMultiplier").value_or(0));
		_status.frameGenerationOn = status.boolean("appliedFrameGenerationOn").value_or(false);
		_status.gameFrameGenerationOn = status.boolean("gameFrameGenerationOn").value_or(false);
		_status.safeMaximum = static_cast<unsigned int>(status.integer("safeMaximumMultiplier").value_or(0));
		_status.dynamicKnown = status.boolean("dynamicMfgSupportKnown").value_or(false);
		_status.dynamicSupported = status.boolean("dynamicMfgSupported").value_or(false);
		// Frame rates from the route OptiMFG is running: NVIDIA's frame generation (realFps / dlssFps), or its XeSS
		// frame generation route (xemfg base / output), which reports its own and leaves the first pair at 0.
		const long long dlssReal = status.integer("realFpsMilli").value_or(0);
		const long long dlssShown = status.integer("dlssFpsMilli").value_or(0);
		const long long xeBase = status.integer("xemfgBaseFpsMilli").value_or(0);
		const long long xeShown = status.integer("xemfgOutputFpsMilli").value_or(0);
		const bool fromXe = dlssReal <= 0 && dlssShown <= 0 && (xeBase > 0 || xeShown > 0);
		_status.gameFps = static_cast<double>(fromXe ? xeBase : dlssReal) / 1000.0;
		_status.displayedFps = static_cast<double>(fromXe ? xeShown : dlssShown) / 1000.0;
	}

	bool MfgLink::compat_installed() const
	{
		std::error_code error;
		return !_compatIni.empty() && std::filesystem::exists(_compatIni, error) && !std::filesystem::exists(_unlocker, error);
	}

	bool MfgLink::request(MfgMode mode, unsigned int multiplier, unsigned int dynamicTarget)
	{
		_error.clear();
		// The RTX 40/50 engine's file is never written on RTX 20 and 30 cards.
		if (compat_installed())
		{
			_error = tr("On RTX 20 and 30 cards, pick the multiplier on the Performance page.");
			return false;
		}
		if (_controlPath.empty())
		{
			_error = tr("OptiMFG isn't installed in this game.");
			return false;
		}
		// Stay inside the limits the runtime reports, as its own menu does.
		const MfgStatus &now = _status;
		if (mode == MfgMode::fixed && now.safeMaximum >= 2 && multiplier > now.safeMaximum)
			multiplier = now.safeMaximum;
		if (mode == MfgMode::dynamic && !(now.dynamicKnown && now.dynamicSupported))
		{
			_error = tr("Dynamic isn't available in this game on your GPU.");
			return false;
		}
		if (multiplier < 2) multiplier = 2;
		if (multiplier > 6) multiplier = 6;
		if (dynamicTarget > 1000) dynamicTarget = 1000;

		// Edit the existing file so settings OptiShade doesn't manage are kept.
		std::string text;
		FlatJson control;
		if (!read_text(_controlPath, text) || !control.parse(text))
			control = FlatJson{};
		// OptiShade's settings stay in control (older installs wrote "optiscaler").
		control.set_string("optiScalerUi", "rtxmfg");
		control.set_boolean("followGame", mode == MfgMode::follow);
		control.set_string("mode", mode == MfgMode::follow ? "follow" : mode == MfgMode::dynamic ? "dynamic" : "fixed");
		control.set_integer("multiplier", mode == MfgMode::follow ? 2 : multiplier);
		control.set_integer("dynamicTargetFrameRate", dynamicTarget);
		if (!control.integer("version"))
			control.set_integer("version", 13);
		if (!write_text_atomic(_controlPath, control.serialize()))
		{
			_error = tr("Couldn't save the OptiMFG setting.");
			return false;
		}
		_status.requestedMode = mode;
		_status.requestedMultiplier = multiplier;
		_status.dynamicTarget = dynamicTarget;
		return true;
	}
}
