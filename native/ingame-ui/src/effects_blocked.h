// Why Image Effects didn't start: another effects mod in the game had started first, and only one can run. Image
// Effects says so in its own log, which it writes afresh at every start.
#pragma once

#include <filesystem>
#include <fstream>
#include <string>

namespace optishade
{
	// The other mod's file name ("dxgi.dll"), or empty when that isn't what happened.
	inline std::string effects_blocked_by(const std::string &log)
	{
		const std::string mark = "instance was already loaded from '";
		const size_t at = log.find(mark);
		if (at == std::string::npos)
			return {};
		const size_t from = at + mark.size();
		const size_t to = log.find('\'', from);
		if (to == std::string::npos || log.find('\n', from) < to)
			return {};
		const std::string path = log.substr(from, to - from);
		const size_t slash = path.find_last_of("\\/");
		const std::string name = slash == std::string::npos ? path : path.substr(slash + 1);
		return name.size() <= 80 ? name : std::string();
	}

	inline std::string effects_blocked_in(const std::filesystem::path &folder)
	{
		for (const wchar_t *name : { L"OptiShadeEffects.log", L"OptiShadeEffects64.log", L"OptiShadeEffects32.log" })
		{
			std::ifstream file(folder / name, std::ios::binary);
			if (!file)
				continue;
			std::string head(8192, '\0');
			file.read(head.data(), static_cast<std::streamsize>(head.size()));
			head.resize(static_cast<size_t>(file.gcount()));
			if (std::string by = effects_blocked_by(head); !by.empty())
				return by;
		}
		return {};
	}
}
