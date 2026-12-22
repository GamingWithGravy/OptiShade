// Glass cockpit (Microsoft Flight Simulator 2024): controls for Glass Cockpit DLSS
// Fix by IFreemz, the official unmodified add-on. OptiShade changes it only
// through its own settings file (glass-cockpit-dlss-fix.ini beside it), which the
// add-on reads again within a second of a change.
#include <thread>
#include "menu.h"
#include "widgets.h"
#include "i18n.h"

#include <Windows.h>
#include <shellapi.h>
#include <cctype>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

namespace optishade
{
	namespace
	{
		constexpr const wchar_t *ADDON_FILE = L"glass-cockpit-dlss-fix.addon64";
		constexpr const wchar_t *SETTINGS_FILE = L"glass-cockpit-dlss-fix.ini";

		// The add-on's settings file, edited line by line so everything else in it stays as it was.
		// Its main settings sit before any [section], which the Windows profile functions can't read.
		class IniText
		{
		public:
			void load(const std::filesystem::path &file)
			{
				_file = file;
				_lines.clear();
				std::ifstream in(file, std::ios::binary);
				std::string line;
				while (std::getline(in, line))
				{
					if (!line.empty() && line.back() == '\r')
						line.pop_back();
					_lines.push_back(line);
				}
				std::error_code ec;
				_stamp = std::filesystem::last_write_time(file, ec);
			}

			bool changed_on_disk() const
			{
				std::error_code ec;
				return std::filesystem::last_write_time(_file, ec) != _stamp;
			}

			std::string get(const std::string &section, const std::string &key, const std::string &fallback) const
			{
				std::string current;
				for (const std::string &line : _lines)
				{
					const std::string t = trim(line);
					if (!t.empty() && t.front() == '[')
					{
						current = lower(t.substr(1, t.find(']') - 1));
						continue;
					}
					if (current != section || t.empty() || t.front() == ';' || t.front() == '#')
						continue;
					const size_t eq = t.find('=');
					if (eq != std::string::npos && lower(trim(t.substr(0, eq))) == key)
						return trim(t.substr(eq + 1));
				}
				return fallback;
			}

			void set(const std::string &section, const std::string &key, const std::string &value)
			{
				std::string current;
				size_t sectionEnd = section.empty() ? 0 : std::string::npos;
				for (size_t i = 0; i < _lines.size(); ++i)
				{
					const std::string t = trim(_lines[i]);
					if (!t.empty() && t.front() == '[')
					{
						if (current == section && sectionEnd == std::string::npos)
							sectionEnd = i;
						current = lower(t.substr(1, t.find(']') - 1));
						if (current == section)
							sectionEnd = std::string::npos;
						continue;
					}
					if (current == section)
					{
						const size_t eq = t.find('=');
						if (eq != std::string::npos && lower(trim(t.substr(0, eq))) == key)
						{
							_lines[i] = key + "=" + value;
							return;
						}
						if (!t.empty())
							sectionEnd = i + 1;
					}
				}
				if (section.empty())
				{
					// Main settings go before the first [section].
					size_t at = 0;
					while (at < _lines.size() && trim(_lines[at]).rfind('[', 0) != 0)
						++at;
					_lines.insert(_lines.begin() + static_cast<std::ptrdiff_t>(at), key + "=" + value);
					return;
				}
				if (sectionEnd == std::string::npos || sectionEnd > _lines.size())
				{
					_lines.push_back("[" + section + "]");
					sectionEnd = _lines.size();
				}
				_lines.insert(_lines.begin() + static_cast<std::ptrdiff_t>(sectionEnd), key + "=" + value);
			}

			bool save()
			{
				std::ofstream out(_file, std::ios::binary | std::ios::trunc);
				if (!out)
					return false;
				for (const std::string &line : _lines)
					out << line << "\r\n";
				out.close();
				std::error_code ec;
				_stamp = std::filesystem::last_write_time(_file, ec);
				return true;
			}

		private:
			static std::string trim(const std::string &text)
			{
				const size_t a = text.find_first_not_of(" \t");
				if (a == std::string::npos)
					return {};
				return text.substr(a, text.find_last_not_of(" \t") - a + 1);
			}
			static std::string lower(std::string text)
			{
				std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
				return text;
			}

			std::filesystem::path _file;
			std::vector<std::string> _lines;
			std::filesystem::file_time_type _stamp {};
		};

		IniText g_ini;
		bool g_loaded = false;
		bool g_unsaved = false;

		int to_int(const std::string &text, int fallback)
		{
			if (text.empty())
				return fallback;
			char *end = nullptr;
			const long value = std::strtol(text.c_str(), &end, 10);
			return end == text.c_str() ? fallback : static_cast<int>(value);
		}

		bool to_bool(const std::string &text, bool fallback)
		{
			if (text.empty())
				return fallback;
			const char c = static_cast<char>(std::tolower(static_cast<unsigned char>(text[0])));
			return c == '1' || c == 't' || c == 'y' || c == 'o';
		}
	}

	bool cockpit_available(const Settings &)
	{
		static int cached = -1;
		if (cached < 0)
		{
			wchar_t exe[MAX_PATH] = {};
			GetModuleFileNameW(nullptr, exe, MAX_PATH);
			cached = _wcsicmp(std::filesystem::path(exe).filename().c_str(), L"FlightSimulator2024.exe") == 0 ? 1 : 0;
#if defined(OPTISHADE_HARNESS) || defined(OPTISHADE_MENU_TEST)
			// Developer-only: the test window stands in for the sim.
			if (GetEnvironmentVariableW(L"OPTISHADE_TEST_MSFS", nullptr, 0) > 0)
				cached = 1;
#endif
		}
		return cached == 1;
	}


	namespace
	{
		constexpr const char *WEBSITE = "https://github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix";
		constexpr const char *ISSUES = "https://github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix/issues";

		// printf into a string (translated patterns can be longer than the English).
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

		// What the add-on's own log says (glass-cockpit-dlss-fix.log beside it): the
		// same facts its own panel shows, read every second while this page is open.
		struct CockpitLog
		{
			std::filesystem::path file;
			std::string version, gpu, driver;
			bool nvidia = true;
			bool dlssLoaded = false, fsrLoaded = false;
			bool dlssFrame = false, fsrFrame = false, frameGenOnly = false;
			bool shaderFound = false, screenRecorded = false, active = false;
			std::string activeDetail;   // "DLSS 1707x960 -> 2560x1440"
			bool tint = false;
			int enabled = -1;   // the fix on or off as the add-on has it now (its start line, then its own switch); -1 unknown
			std::string problem;        // the latest plain-language problem, if any
			std::vector<std::string> warnings;
		};

		CockpitLog g_log;
		ULONGLONG g_logRead = 0;

		std::filesystem::path newest_log(const std::filesystem::path &folder)
		{
			std::filesystem::path best;
			std::filesystem::file_time_type bestTime {};
			std::error_code ec;
			for (auto it = std::filesystem::directory_iterator(folder, ec); !ec && it != std::filesystem::directory_iterator(); it.increment(ec))
			{
				const std::wstring name = it->path().filename().wstring();
				if (_wcsnicmp(name.c_str(), L"glass-cockpit-dlss-fix", 22) != 0 || it->path().extension() != L".log" || name.find(L".old.") != std::wstring::npos)
					continue;
				const auto time = it->last_write_time(ec);
				if (best.empty() || time > bestTime)
				{
					best = it->path();
					bestTime = time;
				}
			}
			return best;
		}

		bool starts(const std::string &line, const char *prefix) { return line.rfind(prefix, 0) == 0; }

		// The part of a log line after its time stamp, if it has one ("[12:00:01.234] text").
		std::string body(const std::string &line)
		{
			// The add-on writes "20:59:48 text"; a bracketed stamp is read too.
			if (line.size() > 9 && std::isdigit(static_cast<unsigned char>(line[0])) && std::isdigit(static_cast<unsigned char>(line[1])) && line[2] == ':' && line[5] == ':' && line[8] == ' ')
				return line.substr(9);
			const size_t close = line.find("] ");
			return line.size() > 2 && line[0] == '[' && close != std::string::npos ? line.substr(close + 2) : line;
		}

		std::string field(const std::string &text, const char *name)
		{
			const size_t at = text.find(name);
			if (at == std::string::npos)
				return {};
			size_t start = at + std::strlen(name);
			if (start < text.size() && text[start] == '"')
			{
				const size_t end = text.find('"', start + 1);
				return text.substr(start + 1, end == std::string::npos ? std::string::npos : end - start - 1);
			}
			const size_t end = text.find(' ', start);
			return text.substr(start, end == std::string::npos ? std::string::npos : end - start);
		}

		void read_log(const std::filesystem::path &folder)
		{
			const ULONGLONG now = GetTickCount64();
			if (now - g_logRead < 1000)
				return;
			g_logRead = now;
			CockpitLog log;
			log.file = newest_log(folder);
			std::ifstream in(log.file, std::ios::binary);
			if (!in)
			{
				g_log = log;
				return;
			}
			// Only the last 512 KB: milestones come early, so read the start too when the file is long.
			in.seekg(0, std::ios::end);
			const std::streamoff size = in.tellg();
			std::string text;
			if (size > 0)
			{
				const std::streamoff head = std::min<std::streamoff>(size, 256 * 1024);
				text.resize(static_cast<size_t>(head));
				in.seekg(0);
				in.read(text.data(), head);
				if (size > head)
				{
					const std::streamoff tailSize = std::min<std::streamoff>(size - head, 256 * 1024);
					std::string tail(static_cast<size_t>(tailSize), '\0');
					in.seekg(size - tailSize);
					in.read(tail.data(), tailSize);
					text += "\n" + tail;
				}
			}
			std::istringstream lines(text);
			std::string raw;
			while (std::getline(lines, raw))
			{
				if (!raw.empty() && raw.back() == '\r')
					raw.pop_back();
				const std::string line = body(raw);
				if (starts(line, "Glass Cockpit DLSS Fix ") && log.version.empty())
				{
					const size_t space = line.find(' ', 23);
					log.version = line.substr(23, space == std::string::npos ? std::string::npos : space - 23);
				}
				else if (starts(line, "gpu name="))
				{
					log.gpu = field(line, "name=");
					const std::string vendor = field(line, "vendor=");
					log.nvidia = vendor == "0x10de";
					log.driver = field(line, "driver=");
				}
				else if (starts(line, "note not an NVIDIA GPU"))
					log.nvidia = false;
				else if (starts(line, "milestone DLSS runtime found"))
					log.dlssLoaded = true;
				else if (starts(line, "FSR runtime found"))
					log.fsrLoaded = true;
				else if (starts(line, "milestone first DLSS frame"))
					log.dlssFrame = true;
				else if (starts(line, "milestone first FSR frame"))
					log.fsrFrame = true;
				else if (starts(line, "milestone cockpit display shader") || starts(line, "milestone VR cockpit display shader"))
					log.shaderFound = true;
				else if (starts(line, "milestone first cockpit screen recorded") || starts(line, "milestone first VR cockpit screen recorded") || starts(line, "milestone first painted screen recorded") || starts(line, "milestone screen texture found"))
					log.screenRecorded = true;
				else if (starts(line, "milestone first overlay frame drawn"))
				{
					log.active = true;
					log.activeDetail = std::string(log.dlssFrame ? "DLSS " : log.fsrFrame ? "FSR " : "") + format(tr("%s to %s"), field(line, "render=").c_str(), field(line, "output=").c_str());
				}
				else if (starts(line, "setting tint="))
					log.tint = line.size() > 13 && line[13] == '1';
				else if (starts(line, "setting overlay="))
					log.enabled = line.size() > 16 && line[16] == '1' ? 1 : 0;
				else if (starts(line, "addon path="))
				{
					const std::string on = field(line, "enabled=");
					if (!on.empty())
						log.enabled = on == "1" ? 1 : 0;
				}
				else if (starts(line, "WARNING only DLSS Frame Generation"))
					log.frameGenOnly = true;
				if (starts(line, "WARNING ") || starts(line, "ERROR "))
				{
					log.problem = line.substr(line.find(' ') + 1);
					if (log.warnings.size() < 6)
						log.warnings.push_back(line);
				}
				if (starts(line, "note DLSS calls reach the add-on again"))
					log.problem.clear();
			}
			if (log.active)
				log.problem.clear();
			g_log = log;
		}

		// The add-on reads [overlay] and [advanced] (older OptiShade wrote these keys above any section, where the
		// add-on never looks).
		template <typename Ini>
		std::string setting(const Ini &ini, const char *section, const char *key)
		{
			const std::string value = ini.get(section, key, "");
			return value.empty() ? ini.get("", key, "") : value;
		}

		// A setting was changed in this game session: it applies from the next start (the add-on reads its file once).
		bool g_changedThisRun = false;

		void open_url(const char *url) { ShellExecuteA(nullptr, "open", url, nullptr, nullptr, SW_SHOWNORMAL); }

		// The add-on's own green tint key; the tint isn't saved, so it's switched the way the add-on expects.
		// The keys stay down for a few frames: pressed and let go in the same instant, an add-on that looks at the keys once a
		// frame never saw them, and the switch did nothing (1.0.149).
		void press_tint_key()
		{
			std::thread([] {
				INPUT keys[3] = {};
				const WORD codes[3] = { VK_CONTROL, VK_SHIFT, VK_F11 };
				for (int i = 0; i < 3; ++i)
				{
					keys[i].type = INPUT_KEYBOARD;
					keys[i].ki.wVk = codes[i];
				}
				SendInput(3, keys, sizeof(INPUT));
				Sleep(120);
				for (int i = 0; i < 3; ++i)
				{
					keys[i] = {};
					keys[i].type = INPUT_KEYBOARD;
					keys[i].ki.wVk = codes[2 - i];
					keys[i].ki.dwFlags = KEYEVENTF_KEYUP;
				}
				SendInput(3, keys, sizeof(INPUT));
			}).detach();
		}

		enum class Check { ok, waiting, failed };

		// A translated label with an ID that stays the same in every language.
		std::string with_id(const char *text, const char *id) { return std::string(text) + "###" + id; }

		void check_row(Check state, const char *label, const std::string &detail)
		{
			ui::status_row(state == Check::ok ? ui::Icon::check : ui::Icon::info, label,
				detail.empty() ? (state == Check::ok ? tr("OK") : tr("Not yet")) : detail.c_str(),
				state == Check::ok ? ui::Tone::good : state == Check::failed ? ui::Tone::bad : ui::Tone::neutral);
		}
	}

	bool atmosphere_installed(const Settings &settings)
	{
		static ULONGLONG checked = 0;
		static bool installed = false;
		const ULONGLONG now = GetTickCount64();
		if (checked == 0 || now - checked > 2000)
		{
			checked = now;
			std::error_code ec;
			installed = std::filesystem::exists(settings.folder / L"AtmosphereMod.addon64", ec);
		}
		return installed;
	}

	bool glassfix_installed(const Settings &settings)
	{
		// Checked at most every two seconds: the sidebar asks every frame.
		static ULONGLONG checked = 0;
		static bool installed = false;
		const ULONGLONG now = GetTickCount64();
		if (checked == 0 || now - checked > 2000)
		{
			checked = now;
			std::error_code ec;
			installed = cockpit_available(settings) && std::filesystem::exists(settings.folder / ADDON_FILE, ec);
		}
		return installed;
	}

	void draw_cockpit(Menu &menu, Host &)
	{
		ui::page_title(tr("Glass cockpit"), format(tr("Removes DLSS and FSR ghosting from the glass cockpit screens in %s."), "Microsoft Flight Simulator 2024").c_str());

		const std::filesystem::path folder = menu.settings.folder;
		std::error_code ec;
		const bool installed = std::filesystem::exists(folder / ADDON_FILE, ec);
		if (!installed)
		{
			ui::card("##glassabout", tr("Glass Cockpit DLSS Fix by IFreemz"), "github.com/IFreemz/msfs2024-glass-cockpit-dlss-fix", [&] {
				ui::status_row(ui::Icon::cockpit, tr("Add-on"), tr("Not installed"), ui::Tone::neutral);
				ui::note(tr("Add it in the launcher from Add-ons, or in Library tick \"Include GlassFix by IFreemz\" and press Update. It needs Image Effects."));
			});
			return;
		}

		const std::filesystem::path file = folder / SETTINGS_FILE;
		if (!g_loaded || (!g_unsaved && g_ini.changed_on_disk()))
		{
			g_ini.load(file);
			g_loaded = true;
		}
		read_log(folder);
		const CockpitLog &log = g_log;

		bool changed = false;
		const bool changedThisRun = g_changedThisRun;
		bool enabled = to_bool(setting(g_ini, "overlay", "enabled"), true);
		bool extra = to_bool(setting(g_ini, "overlay", "extra_smoothing"), false);
		int smoothing = to_int(setting(g_ini, "overlay", "line_smoothing"), 35);
		bool jitterPositive = to_bool(setting(g_ini, "overlay", "jitter_positive"), true);
		int strength = to_int(setting(g_ini, "advanced", "glass_strength"), 100);

		// Name, links and the one-line status, as in the add-on's own panel.
		ui::card("##glassabout", "Glass Cockpit DLSS Fix", nullptr, [&] {
			const std::string title = (log.version.empty() ? std::string(tr("Version unknown")) : format(tr("Version %s"), log.version.c_str())) + "  \xC2\xB7  " + tr("by IFreemz");
			ImGui::TextColored(ui::colors().muted, "%s", title.c_str());
			if (ui::button(with_id(tr("GitHub page"), "github").c_str()))
				open_url(WEBSITE);
			ImGui::SameLine();
			if (ui::button(with_id(tr("Report a problem"), "report-problem").c_str()))
				open_url(ISSUES);
			ImGui::Separator();
			// The add-on's own words (its log has no translations) stay as they are.
			std::string summary;
			ui::Tone tone = ui::Tone::warn;
			if (log.file.empty())
				summary = tr("Waiting for the add-on. It reports once the sim has started with it.");
			else if (log.enabled == 0 || (log.enabled < 0 && !enabled))
				summary = tr("Off (press Ctrl+Shift+F9 to turn on)");
			else if (log.active)
			{
				summary = format(tr("Working, fixing the cockpit screens (%s)"), log.activeDetail.c_str());
				tone = ui::Tone::good;
			}
			else if (!log.problem.empty())
			{
				summary = format(tr("Not working: %s"), log.problem.c_str());
				tone = ui::Tone::bad;
			}
			else
				summary = tr("Waiting for a glass cockpit with DLSS or FSR selected");
			ui::status_row(ui::Icon::cockpit, tr("Status"), summary.c_str(), tone);
		});

		ui::card("##glasssettings", tr("Settings"), tr("The add-on reads these when the sim starts"), [&] {
			ui::setting_row(tr("Fix enabled  (Ctrl+Shift+F9)"), nullptr, [&] {
				if (ui::switch_pill("##glasson", &enabled))
				{
					g_ini.set("overlay", "enabled", enabled ? "1" : "0");
					changed = true;
				}
			});
			ImGui::Separator();
			ImGui::BeginDisabled(!enabled);
			ui::setting_row(tr("Line smoothing"), tr("Smooths stair steps on thin slanted lines, like DLSS did. 0 = sharpest, 35 = default, 50 = softest."), [&] {
				if (ui::track_int("##smoothing", &smoothing, 0, extra ? 100 : 50, smoothing ? "%d%%" : tr("off (sharpest)")))
				{
					g_ini.set("overlay", "line_smoothing", std::to_string(std::clamp(smoothing, 0, extra ? 100 : 50))); // a typed number can be anything
					changed = true;
				}
			});
			ImGui::Separator();
			ui::setting_row(tr("Allow smoothing above 50%"), tr("Lets line smoothing go up to 100%."), [&] {
				if (ui::switch_pill("##extra", &extra))
				{
					g_ini.set("overlay", "extra_smoothing", extra ? "1" : "0");
					if (!extra && smoothing > 50)
						g_ini.set("overlay", "line_smoothing", "50");
					changed = true;
				}
			});
			ImGui::Separator();
			ui::setting_row(tr("Green tint on fixed screens  (Ctrl+Shift+F11)"), tr("Shows which screens are being fixed. Just for checking, so it isn't saved."), [&] {
				bool tint = log.tint;
				if (ui::switch_pill("##tint", &tint))
					press_tint_key();
			});
			ImGui::EndDisabled();
			if (!jitterPositive || strength != 100)
				ImGui::TextColored(ui::colors().warn, "%s", tr("Some advanced settings are changed (see Advanced below)"));
			if (changedThisRun)
				ImGui::TextColored(ui::colors().warn, "%s", tr("Changed: this applies the next time the sim starts. Ctrl+Shift+F9 switches the fix on or off straight away."));
		});

		ui::card("##glasschecks", tr("Checks"), nullptr, [&] {
			check_row(log.gpu.empty() ? Check::waiting : Check::ok, "GPU",
				log.gpu.empty() ? std::string() : log.gpu + (log.driver.empty() ? std::string() : "  " + format(tr("(driver %s)"), log.driver.c_str())) + (log.nvidia ? std::string() : std::string("  - ") + tr("FSR only")));
			std::string upscaler;
			if (log.dlssFrame) upscaler = "DLSS";
			if (log.fsrFrame) upscaler += upscaler.empty() ? "FSR" : ", FSR";
			check_row(!upscaler.empty() ? Check::ok : log.frameGenOnly ? Check::failed : Check::waiting, tr("Upscaler running"),
				!upscaler.empty() ? upscaler
				: log.frameGenOnly ? tr("only DLSS Frame Generation (set Anti-Aliasing to DLSS or FSR in the sim's graphics settings)")
				: log.dlssLoaded || log.fsrLoaded ? tr("loaded but not in use yet (select DLSS or FSR in the sim's graphics settings)") : tr("not loaded yet"));
			check_row(log.shaderFound ? Check::ok : Check::waiting, tr("Cockpit display shader"), log.shaderFound ? tr("found") : tr("not seen yet (load a flight with a glass cockpit)"));
			check_row(log.screenRecorded ? Check::ok : Check::waiting, tr("Cockpit screens"), log.screenRecorded ? tr("recorded") : tr("none recorded yet"));
			check_row(log.active ? Check::ok : Check::waiting, tr("Fix drawn after upscaling"), log.active ? tr("yes") : tr("not yet"));
		});

		ui::card("##glasstrouble", tr("Troubleshooting"), nullptr, [&] {
			// The add-on's own words.
			if (!log.problem.empty())
				ui::note(log.problem.c_str());
			ImGui::BeginDisabled(log.file.empty());
			if (ui::button(with_id(tr("Open log folder"), "open-log-folder").c_str()))
			{
				const std::wstring arguments = L"/select,\"" + log.file.wstring() + L"\"";
				ShellExecuteW(nullptr, L"open", L"explorer.exe", arguments.c_str(), nullptr, SW_SHOWNORMAL);
			}
			ImGui::SameLine();
			if (ui::button(with_id(tr("Copy report"), "copy-report").c_str()))
			{
				// The report stays in English: it's for the add-on's author.
				std::string report = "Glass Cockpit DLSS Fix " + (log.version.empty() ? std::string("?") : log.version) + " (installed by OptiShade 1.0)\n";
				report += "gpu: " + (log.gpu.empty() ? std::string("unknown") : log.gpu) + (log.driver.empty() ? "" : " (driver " + log.driver + ")") + "\n";
				report += std::string("dlss: ") + (log.dlssLoaded ? "loaded" : "not loaded") + (log.dlssFrame ? ", upscaling" : "") + "\n";
				report += std::string("fsr: ") + (log.fsrLoaded ? "loaded" : "not loaded") + (log.fsrFrame ? ", upscaling" : "") + "\n";
				report += "shader_found=" + std::to_string(log.shaderFound) + " screens_recorded=" + std::to_string(log.screenRecorded) + " active=" + std::to_string(log.active) + "\n";
				report += "enabled=" + std::to_string(enabled) + " jitter_positive=" + std::to_string(jitterPositive) + " tint=" + std::to_string(log.tint) +
					" line_smoothing=" + std::to_string(smoothing) + " extra_smoothing=" + std::to_string(extra) + " glass_strength=" + std::to_string(strength) + "\n";
				for (const auto &warning : log.warnings)
					report += warning + "\n";
				ImGui::SetClipboardText(report.c_str());
			}
			ImGui::EndDisabled();
			ui::note(format(tr("For bug reports, attach %s and %s from the log folder."), "glass-cockpit-dlss-fix.log", ".old.log").c_str());
		});

		// Settings that only help in specific cases; collapsed so they aren't mistaken for quality settings.
		ui::card("##glassadvanced", tr("Advanced"), tr("Only change these if asked to in a bug report"), [&] {
			ImGui::BeginDisabled(!enabled);
			ui::setting_row(tr("Flip jitter direction  (Ctrl+Shift+F10)"), tr("Only needed if the screen text shimmers while the camera is still."), [&] {
				bool flipped = !jitterPositive;
				if (ui::switch_pill("##jitter", &flipped))
				{
					g_ini.set("overlay", "jitter_positive", flipped ? "0" : "1");
					changed = true;
				}
			});
			ImGui::Separator();
			ui::setting_row(tr("Glass layer"), tr("How much of the sim's glass effects (dirt, glare, reflections, shadows) is kept on fixed screens. 100 = all (default). Lower values can help if quickly changing numbers leave a milky trail."), [&] {
				if (ui::track_int("##strength", &strength, 0, 100, "%d%%"))
				{
					g_ini.set("advanced", "glass_strength", std::to_string(std::clamp(strength, 0, 100)));
					changed = true;
				}
			});
			ImGui::Separator();
			if (ui::button(with_id(tr("Reset to defaults"), "reset-defaults").c_str()))
			{
				g_ini.set("overlay", "jitter_positive", "1");
				g_ini.set("advanced", "glass_strength", "100");
				changed = true;
			}
			ImGui::EndDisabled();
			std::error_code atmoError;
			if (std::filesystem::exists(folder / L"AtmosphereMod.addon64", atmoError))
				ui::note(tr("AtmosphereMod is installed too, and Ctrl+Shift+F9 switches it as well. Use the switch on this page for the cockpit fix so you don't turn both off."));
		});

		if (changed)
		{
			g_unsaved = true;
			g_changedThisRun = true;
		}
		// Written once a slider is let go, not on every step.
		if (g_unsaved && !ImGui::IsMouseDown(ImGuiMouseButton_Left))
		{
			if (!g_ini.save())
				ui::note(tr("Couldn't save the settings. Check the game folder isn't read-only."));
			g_unsaved = false;
		}
	}
}
