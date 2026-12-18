// The effects bridge: plain text between the menu (in Fusion Engine or the
// effects runtime) and the OptiShade add-on in the effects runtime. Text keeps
// memory and C++ objects from crossing between the two DLLs.
//
// The add-on exports:  extern "C" const OptiShadeEffectsBridge *OptiShadeEffects_Bridge();
//
// Snapshot (read), one record per line, fields separated by tabs:
//   look    <path>
//   effects <0|1>
//   perf    <0|1>
//   snap    <idle|busy|saved|failed> <sequence> <path>
//   tech    <effect> <name> <label> <0|1>
//   state   <loading|ready>                 only from OptiShade's own effects runtime
//   failed  <effect> <reason>               failed to compile
//   watch   <effect>                       settings of this effect follow
//   set     <name> <label> <tooltip> <category> <uiType> <f|i|b> <components>
//           <v1,v2,..> <min> <max> <step> <items separated by \x1f>
// Commands (post): one line each, same separators:
//   switch <path> | save | saveas <path> | revert | effects <0|1> | tech <effect> <name> <0|1>
//   watch <effect> | setf/seti/setb <effect> <name> <v1,v2,..> | reset <effect> <name>
//   reload | perf <0|1> | snapshot
#pragma once

#include <cstdint>
#include <string>
#include <vector>

extern "C"
{
	struct OptiShadeEffectsBridge
	{
		uint32_t version;
		// Copies the snapshot into out (null-terminated); returns its full length.
		int (*read)(char *out, int capacity);
		// Queues one command; applied on the effects runtime's thread next frame.
		void (*post)(const char *command);
	};
}

namespace optishade::bridge
{
	constexpr uint32_t VERSION = 1;
	constexpr char FIELD = '\t';
	constexpr char ITEM = '\x1f';

	// Tabs and line breaks inside a value would break the record: they become spaces.
	inline std::string clean(std::string text)
	{
		for (char &c : text)
			if (c == '\t' || c == '\n' || c == '\r')
				c = ' ';
		return text;
	}

	// One choice of a list: also loses the item separator.
	inline std::string clean_item(std::string text)
	{
		for (char &c : text)
			if (c == ITEM)
				c = ' ';
		return clean(std::move(text));
	}

	inline std::vector<std::string> split(const std::string &text, char separator)
	{
		std::vector<std::string> parts;
		size_t start = 0;
		for (;;)
		{
			const size_t at = text.find(separator, start);
			parts.push_back(text.substr(start, at == std::string::npos ? std::string::npos : at - start));
			if (at == std::string::npos)
				return parts;
			start = at + 1;
		}
	}

	template <typename... Parts>
	std::string record(const Parts &...parts)
	{
		std::string line;
		((line += clean(std::string(parts)), line += FIELD), ...);
		line.back() = '\n';
		return line;
	}
}
