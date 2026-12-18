// "OptiShade NVIDIA Settings.exe": reads and changes one game's NVIDIA driver profile, through
// NVIDIA's own driver interface (NVAPI), and reads the card's power limit (NVIDIA's nvml.dll).
// Run by the launcher only when the user opens or saves the NVIDIA settings page; it does one
// thing, prints one JSON line and exits.
//
//   read  <game exe path>                                the profile and the settings listed below
//   apply <game exe path> <profile name> <id>=<value>... set (or <id>=default: the driver's own)
//         [+ <game exe path> <profile name> ...]         more games, saved together
//         a value of "forget" for "profile" removes a profile this program made, when it is empty
//   power                                                the card's power limits, in watts
//   limit <card index> <watts or default>                the card's power limit, from its minimum to its
//                                                        default; Windows forgets it at the next restart
//   elevated <output file> <command> ...                 the same command after Windows' own administrator
//                                                        prompt (asked for by the launcher only when the
//                                                        driver needs it); its JSON goes to the file
//
// "--dry-run" first: everything is done in a session that is never saved.
// Only the settings listed here can be changed. Exit code 0 on success, 2 when there is no NVIDIA
// driver, 3 when Windows only lets an administrator save it, 1 on any other failure.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <shellapi.h>
#include <nvapi.h>
#include <NvApiDriverSettings.h>
#include <cstdio>
#include <cwchar>
#include <string>
#include <vector>

namespace
{
	struct Known
	{
		const char *name;
		NvU32 id;
	};

	constexpr Known KNOWN[] = {
		{ "srOverride", NGX_DLSS_SR_OVERRIDE_ID },
		{ "srPreset", NGX_DLSS_SR_OVERRIDE_RENDER_PRESET_SELECTION_ID },
		{ "rrOverride", NGX_DLSS_RR_OVERRIDE_ID },
		{ "rrPreset", NGX_DLSS_RR_OVERRIDE_RENDER_PRESET_SELECTION_ID },
		{ "fgOverride", NGX_DLSS_FG_OVERRIDE_ID },
		{ "fgPreset", NGX_DLSS_FG_OVERRIDE_RENDER_PRESET_SELECTION_ID },
		{ "maxFps", FRL_FPS_ID },
		{ "powerMode", PREFERRED_PSTATE_ID },
		// NVIDIA Smooth Motion (not in NVIDIA's public headers): the switch NVIDIA's app sets, and the graphics APIs it
		// may run on. NVIDIA's own profiles set the second to 0 for programs it must never run in.
		{ "smoothMotion", 0xB0D384C0 },
		{ "smoothMotionApis", 0xB0CC0875 },
	};

	std::string utf8(const std::wstring &text)
	{
		if (text.empty())
			return {};
		const int size = WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
		std::string out(size, '\0');
		WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), out.data(), size, nullptr, nullptr);
		return out;
	}

	std::string json_text(const std::string &text)
	{
		std::string out = "\"";
		for (const char c : text)
		{
			if (c == '"' || c == '\\') { out += '\\'; out += c; }
			else if (static_cast<unsigned char>(c) < 0x20) { char buf[8]; std::snprintf(buf, sizeof(buf), "\\u%04x", c); out += buf; }
			else out += c;
		}
		return out + "\"";
	}

	int fail(const char *what, NvAPI_Status status, int code = 1)
	{
		NvAPI_ShortString message = {};
		NvAPI_GetErrorMessage(status, message);
		if (status == NVAPI_INVALID_USER_PRIVILEGE)
			code = 3;
		std::printf("{\"ok\":false,\"error\":%s,\"status\":%d,\"detail\":%s}\n", json_text(what).c_str(), static_cast<int>(status), json_text(message).c_str());
		return code;
	}

	void copy_unicode(NvAPI_UnicodeString target, const std::wstring &text)
	{
		const size_t length = text.size() < NVAPI_UNICODE_STRING_MAX - 1 ? text.size() : NVAPI_UNICODE_STRING_MAX - 1;
		for (size_t i = 0; i < length; ++i)
			target[i] = static_cast<NvU16>(text[i]);
		target[length] = 0;
	}

	std::wstring from_unicode(const NvAPI_UnicodeString text)
	{
		std::wstring out;
		for (size_t i = 0; i < NVAPI_UNICODE_STRING_MAX && text[i]; ++i)
			out += static_cast<wchar_t>(text[i]);
		return out;
	}

	struct Value
	{
		bool own = false;       // set in this profile by someone (not the driver's own choice for the game)
		bool known = false;     // this driver has the setting
		NvU32 current = 0;
	};

	Value read_value(NvDRSSessionHandle session, NvDRSProfileHandle profile, NvU32 id)
	{
		Value value;
		NVDRS_SETTING setting = {};
		setting.version = NVDRS_SETTING_VER;
		if (NvAPI_DRS_GetSetting(session, profile, id, &setting) != NVAPI_OK)
			return value;
		value.known = true;
		value.current = setting.u32CurrentValue;
		value.own = setting.settingLocation == NVDRS_CURRENT_PROFILE_LOCATION && !setting.isCurrentPredefined;
		return value;
	}

	std::string values_json(NvDRSSessionHandle session, NvDRSProfileHandle profile)
	{
		std::string out = "{";
		for (const Known &item : KNOWN)
		{
			const Value value = read_value(session, profile, item.id);
			char text[120];
			std::snprintf(text, sizeof(text), "%s\"%s\":{\"own\":%s,\"known\":%s,\"value\":%u}", out.size() > 1 ? "," : "", item.name,
				value.own ? "true" : "false", value.known ? "true" : "false", value.current);
			out += text;
		}
		return out + "}";
	}

	struct Session
	{
		NvDRSSessionHandle handle = nullptr;
		~Session() { if (handle) NvAPI_DRS_DestroySession(handle); }
	};

	int power()
	{
		wchar_t system[MAX_PATH] = {};
		GetSystemDirectoryW(system, MAX_PATH);
		const HMODULE module = LoadLibraryExW((std::wstring(system) + L"\\nvml.dll").c_str(), nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
		const auto get = [&](const char *name) { return module ? GetProcAddress(module, name) : nullptr; };
		const auto init = reinterpret_cast<int (*)()>(get("nvmlInit_v2"));
		const auto handle = reinterpret_cast<int (*)(unsigned int, void **)>(get("nvmlDeviceGetHandleByIndex_v2"));
		const auto count = reinterpret_cast<int (*)(unsigned int *)>(get("nvmlDeviceGetCount_v2"));
		const auto limits = reinterpret_cast<int (*)(void *, unsigned int *, unsigned int *)>(get("nvmlDeviceGetPowerManagementLimitConstraints"));
		const auto standard = reinterpret_cast<int (*)(void *, unsigned int *)>(get("nvmlDeviceGetPowerManagementDefaultLimit"));
		const auto current = reinterpret_cast<int (*)(void *, unsigned int *)>(get("nvmlDeviceGetPowerManagementLimit"));
		const auto use = reinterpret_cast<int (*)(void *, unsigned int *)>(get("nvmlDeviceGetPowerUsage"));
		const auto temperature = reinterpret_cast<int (*)(void *, int, unsigned int *)>(get("nvmlDeviceGetTemperature"));
		const auto name = reinterpret_cast<int (*)(void *, char *, unsigned int)>(get("nvmlDeviceGetName"));
		unsigned int devices = 0;
		if (!init || !handle || !count || !limits || !standard || !current || init() != 0 || count(&devices) != 0 || devices == 0)
		{
			std::printf("{\"ok\":false,\"error\":\"No NVIDIA driver found\"}\n");
			return 2;
		}
		std::string list;
		for (unsigned int i = 0; i < devices; ++i)
		{
			void *device = nullptr;
			unsigned int low = 0, high = 0, normal = 0, now = 0, watts = 0, degrees = 0;
			char text[96] = {};
			if (handle(i, &device) != 0 || limits(device, &low, &high) != 0 || standard(device, &normal) != 0 || current(device, &now) != 0)
				continue;
			if (use) use(device, &watts);
			if (temperature) temperature(device, 0, &degrees);
			if (name) name(device, text, sizeof(text));
			char item[320];
			std::snprintf(item, sizeof(item), "%s{\"index\":%u,\"name\":%s,\"min\":%u,\"max\":%u,\"default\":%u,\"limit\":%u,\"using\":%u,\"temperature\":%u}", list.empty() ? "" : ",", i,
				json_text(text).c_str(), low / 1000, high / 1000, normal / 1000, now / 1000, watts / 1000, degrees);
			list += item;
		}
		std::printf("{\"ok\":true,\"cards\":[%s]}\n", list.c_str());
		return 0;
	}
}

namespace
{
	std::wstring quoted(const std::wstring &text)
	{
		std::wstring out = L"\"";
		size_t slashes = 0;
		for (const wchar_t c : text)
		{
			if (c == L'\\') { ++slashes; continue; }
			out.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
			slashes = 0;
			out += c;
		}
		out.append(slashes * 2, L'\\');
		return out + L"\"";
	}

	int run_elevated(int argc, wchar_t **argv, int at)
	{
		wchar_t self[MAX_PATH] = {};
		if (GetModuleFileNameW(nullptr, self, MAX_PATH) == 0)
			return 1;
		std::wstring params = L"to-file";
		for (int i = at + 1; i < argc; ++i)
			params += L" " + quoted(argv[i]);
		SHELLEXECUTEINFOW info = { sizeof(info) };
		info.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
		info.lpVerb = L"runas";
		info.lpFile = self;
		info.lpParameters = params.c_str();
		info.nShow = SW_HIDE;
		if (!ShellExecuteExW(&info) || !info.hProcess)
		{
			std::printf("{\"ok\":false,\"error\":\"Windows' administrator prompt was declined\"}\n");
			return 4;
		}
		WaitForSingleObject(info.hProcess, 60'000);
		DWORD code = 1;
		GetExitCodeProcess(info.hProcess, &code);
		CloseHandle(info.hProcess);
		return static_cast<int>(code);
	}

	NvAPI_Status set_one(NvDRSSessionHandle session, NvDRSProfileHandle profile, const Known &known, const std::wstring &wanted)
	{
		if (wanted == L"default")
		{
			// Back to the driver's own: what it ships for the game, or nothing.
			NvAPI_Status status = NvAPI_DRS_RestoreProfileDefaultSetting(session, profile, known.id);
			if (status != NVAPI_OK && status != NVAPI_SETTING_NOT_FOUND)
				status = NvAPI_DRS_DeleteProfileSetting(session, profile, known.id);
			return status == NVAPI_SETTING_NOT_FOUND ? NVAPI_OK : status;
		}
		NVDRS_SETTING setting = {};
		setting.version = NVDRS_SETTING_VER;
		setting.settingId = known.id;
		setting.settingType = NVDRS_DWORD_TYPE;
		setting.u32CurrentValue = static_cast<NvU32>(wcstoul(wanted.c_str(), nullptr, 10));
		return NvAPI_DRS_SetSetting(session, profile, &setting);
	}

	// One game's part of "apply": <exe> <profile name> <id>=<value>...
	int apply_one(NvDRSSessionHandle session, const std::vector<std::wstring> &args, std::string &result)
	{
		if (args.size() < 3)
			return fail("nothing to change", NVAPI_INVALID_ARGUMENT);
		NvAPI_UnicodeString appName = {};
		copy_unicode(appName, args[0]);
		NVDRS_APPLICATION app = {};
		app.version = NVDRS_APPLICATION_VER;
		NvDRSProfileHandle profile = nullptr;
		bool created = false;
		NvAPI_Status status = NvAPI_DRS_FindApplicationByName(session, appName, &profile, &app);
		if (status != NVAPI_OK || !profile)
		{
			NVDRS_PROFILE info = {};
			info.version = NVDRS_PROFILE_VER;
			copy_unicode(info.profileName, args[1]);
			status = NvAPI_DRS_CreateProfile(session, &info, &profile);
			if (status == NVAPI_PROFILE_NAME_IN_USE)
				status = NvAPI_DRS_FindProfileByName(session, info.profileName, &profile);
			if (status != NVAPI_OK)
				return fail("Couldn't make the game's driver profile", status);
			NVDRS_APPLICATION add = {};
			add.version = NVDRS_APPLICATION_VER;
			copy_unicode(add.appName, args[0]);
			if ((status = NvAPI_DRS_CreateApplication(session, profile, &add)) != NVAPI_OK)
				return fail("Couldn't add the game to its driver profile", status);
			created = true;
		}
		const std::string before = values_json(session, profile);
		bool forget = false;
		for (size_t i = 2; i < args.size(); ++i)
		{
			const size_t equals = args[i].find(L'=');
			const std::string key = utf8(args[i].substr(0, equals));
			const std::wstring wanted = equals == std::wstring::npos ? L"" : args[i].substr(equals + 1);
			if (key == "profile" && wanted == L"forget") { forget = true; continue; }
			const Known *known = nullptr;
			for (const Known &item : KNOWN)
				if (key == item.name)
					known = &item;
			if (!known || wanted.empty())
				return fail("That setting can't be changed here", NVAPI_INVALID_ARGUMENT);
			if ((status = set_one(session, profile, *known, wanted)) != NVAPI_OK)
				return fail("The driver didn't accept a setting", status);
		}
		NVDRS_PROFILE info = {};
		info.version = NVDRS_PROFILE_VER;
		NvAPI_DRS_GetProfileInfo(session, profile, &info);
		const std::string name = utf8(from_unicode(info.profileName));
		const std::string values = values_json(session, profile);
		// A profile OptiShade made, with nothing left in it, goes.
		bool removed = false;
		if (forget && !info.isPredefined && name == utf8(args[1]) && info.numOfApps <= 1 && info.numOfSettings == 0)
			removed = NvAPI_DRS_DeleteProfile(session, profile) == NVAPI_OK;
		result += std::string(result.empty() ? "" : ",") + "{\"exe\":" + json_text(utf8(args[0])) + ",\"profile\":" + json_text(name) + ",\"created\":" + (created ? "true" : "false") +
			",\"removed\":" + (removed ? "true" : "false") + ",\"before\":" + before + ",\"values\":" + values + "}";
		return 0;
	}
}

namespace
{
	int limit(const std::wstring &index, const std::wstring &wanted)
	{
		wchar_t system[MAX_PATH] = {};
		GetSystemDirectoryW(system, MAX_PATH);
		const HMODULE module = LoadLibraryExW((std::wstring(system) + L"\\nvml.dll").c_str(), nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
		const auto get = [&](const char *name) { return module ? GetProcAddress(module, name) : nullptr; };
		const auto init = reinterpret_cast<int (*)()>(get("nvmlInit_v2"));
		const auto handle = reinterpret_cast<int (*)(unsigned int, void **)>(get("nvmlDeviceGetHandleByIndex_v2"));
		const auto limits = reinterpret_cast<int (*)(void *, unsigned int *, unsigned int *)>(get("nvmlDeviceGetPowerManagementLimitConstraints"));
		const auto standard = reinterpret_cast<int (*)(void *, unsigned int *)>(get("nvmlDeviceGetPowerManagementDefaultLimit"));
		const auto current = reinterpret_cast<int (*)(void *, unsigned int *)>(get("nvmlDeviceGetPowerManagementLimit"));
		const auto set = reinterpret_cast<int (*)(void *, unsigned int)>(get("nvmlDeviceSetPowerManagementLimit"));
		void *device = nullptr;
		unsigned int low = 0, high = 0, normal = 0, now = 0;
		if (!init || !handle || !limits || !standard || !current || !set || init() != 0 || handle(static_cast<unsigned int>(wcstoul(index.c_str(), nullptr, 10)), &device) != 0 ||
			limits(device, &low, &high) != 0 || standard(device, &normal) != 0)
		{
			std::printf("{\"ok\":false,\"error\":\"No NVIDIA driver found\"}\n");
			return 2;
		}
		const unsigned int watts = wanted == L"default" ? normal : static_cast<unsigned int>(wcstoul(wanted.c_str(), nullptr, 10)) * 1000;
		// Only downwards: never above what the card comes with.
		if (watts < low || watts > normal)
		{
			std::printf("{\"ok\":false,\"error\":\"This card's limit can be %u to %u W\"}\n", low / 1000, normal / 1000);
			return 1;
		}
		const int status = set(device, watts);
		current(device, &now);
		if (status != 0)
		{
			std::printf("{\"ok\":false,\"error\":\"The driver didn't accept the power limit\",\"status\":%d}\n", status);
			return status == 4 ? 3 : 1; // 4: no permission
		}
		std::printf("{\"ok\":true,\"limit\":%u}\n", now / 1000);
		return 0;
	}
}

int wmain(int argc, wchar_t **argv)
{
	SetConsoleOutputCP(CP_UTF8);
	int at = 1;
	if (argc > 3 && std::wstring(argv[1]) == L"elevated")
		return run_elevated(argc, argv, 1);
	if (argc > 3 && std::wstring(argv[1]) == L"to-file")
	{
		FILE *out = nullptr;
		if (_wfreopen_s(&out, argv[2], L"w", stdout) != 0)
			return 1;
		at = 3;
	}
	const bool dry = argc > at && std::wstring(argv[at]) == L"--dry-run";
	if (dry)
		++at;
	if (argc <= at)
	{
		std::printf("{\"ok\":false,\"error\":\"nothing asked\"}\n");
		return 1;
	}
	const std::wstring command = argv[at];
	if (command == L"power")
		return power();
	if (command == L"limit" && argc > at + 2)
		return limit(argv[at + 1], argv[at + 2]);
	if (argc <= at + 1 || (command != L"read" && command != L"apply"))
	{
		std::printf("{\"ok\":false,\"error\":\"unknown command\"}\n");
		return 1;
	}
	const std::wstring exe = argv[at + 1];

	NvAPI_Status status = NvAPI_Initialize();
	if (status != NVAPI_OK)
		return fail("No NVIDIA driver found", status, 2);
	Session session;
	if ((status = NvAPI_DRS_CreateSession(&session.handle)) != NVAPI_OK)
		return fail("Couldn't open the driver's profiles", status);
	if ((status = NvAPI_DRS_LoadSettings(session.handle)) != NVAPI_OK)
		return fail("Couldn't read the driver's profiles", status);

	// The profile the driver already uses for this EXE, if any.
	NvAPI_UnicodeString appName = {};
	copy_unicode(appName, exe);
	NVDRS_APPLICATION app = {};
	app.version = NVDRS_APPLICATION_VER;
	NvDRSProfileHandle profile = nullptr;
	status = NvAPI_DRS_FindApplicationByName(session.handle, appName, &profile, &app);
	const bool found = status == NVAPI_OK && profile;

	if (command == L"apply")
	{
		std::vector<std::vector<std::wstring>> groups(1);
		for (int i = at + 1; i < argc; ++i)
		{
			if (std::wstring(argv[i]) == L"+") groups.emplace_back();
			else groups.back().push_back(argv[i]);
		}
		std::string result;
		for (const auto &group : groups)
			if (const int code = apply_one(session.handle, group, result); code != 0)
				return code;
		if (!dry && (status = NvAPI_DRS_SaveSettings(session.handle)) != NVAPI_OK)
			return fail("Couldn't save the driver's profile", status);
		std::printf("{\"ok\":true,\"saved\":%s,\"games\":[%s]}\n", dry ? "false" : "true", result.c_str());
		return 0;
	}

	NvDRSProfileHandle base = profile;
	if (!found)
		NvAPI_DRS_GetBaseProfile(session.handle, &base);
	NVDRS_PROFILE info = {};
	info.version = NVDRS_PROFILE_VER;
	if (found)
		NvAPI_DRS_GetProfileInfo(session.handle, profile, &info);
	NvU32 driver = 0;
	NvAPI_ShortString branch = {};
	NvAPI_SYS_GetDriverAndBranchVersion(&driver, branch);
	std::printf("{\"ok\":true,\"profile\":%s,\"driver\":%u,\"values\":%s}\n", found ? json_text(utf8(from_unicode(info.profileName))).c_str() : "null", driver,
		values_json(session.handle, base).c_str());
	return 0;
}
