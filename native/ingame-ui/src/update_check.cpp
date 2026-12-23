#include "update_check.h"

#include <windows.h>
#include <winhttp.h>

#include <array>
#include <memory>
#include <mutex>

namespace optishade::updates
{
	namespace
	{
		std::mutex s_lock;
		State s_found;
		bool s_ready = false;

		void hand_over(State state)
		{
			const std::lock_guard<std::mutex> hold(s_lock);
			s_found = std::move(state);
			s_ready = true;
		}

		bool parts(const std::string &version, std::array<int, 3> &out)
		{
			size_t at = 0;
			for (int part = 0; part < 3; ++part)
			{
				int value = 0, digits = 0;
				for (; at < version.size() && version[at] >= '0' && version[at] <= '9'; ++at, ++digits)
					value = value * 10 + (version[at] - '0');
				if (digits == 0 || digits > 5)
					return false;
				out[static_cast<size_t>(part)] = value;
				if (part < 2 && (at >= version.size() || version[at++] != '.'))
					return false;
			}
			return at == version.size();
		}

		[[maybe_unused]] void look(const std::wstring &game)
		{
			wchar_t data[MAX_PATH] = {};
			const DWORD length = GetEnvironmentVariableW(L"LOCALAPPDATA", data, MAX_PATH);
			State state;
			if (length > 0 && length < MAX_PATH)
			{
				const Info info = read_info(std::filesystem::path(data) / L"OptiShade 1.0" / L"in-game.ini", game);
				state.launcher = info.launcher;
				state.behind = info.behind;
				if (info.look)
					if (const std::string latest = ask_latest(); newer(latest, info.launcher))
						state.latest = latest;
			}
			hand_over(std::move(state));
		}

		[[maybe_unused]] DWORD WINAPI run(void *argument)
		{
			HMODULE self = nullptr;
			{
				const std::unique_ptr<std::wstring> game(static_cast<std::wstring *>(argument));
				// This DLL stays loaded until the look is done.
				GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, reinterpret_cast<LPCWSTR>(&run), &self);
				try { look(*game); } catch (...) { }
			}
			if (self)
				FreeLibraryAndExitThread(self, 0);
			return 0;
		}
	}

	bool valid(const std::string &version)
	{
		std::array<int, 3> ignored {};
		return parts(version, ignored);
	}

	bool newer(const std::string &version, const std::string &than)
	{
		std::array<int, 3> a {}, b {};
		return parts(version, a) && parts(than, b) && a > b;
	}

	std::string version_in(const std::string &address)
	{
		const std::string start = std::string("https://github.com/") + REPOSITORY + "/releases/tag/v";
		if (address.compare(0, start.size(), start) != 0)
			return {};
		const std::string version = address.substr(start.size());
		return valid(version) ? version : std::string();
	}

	Info read_info(const std::filesystem::path &file, const std::wstring &game)
	{
		Info info;
		wchar_t text[32] = {};
		GetPrivateProfileStringW(L"Launcher", L"Version", L"", text, static_cast<DWORD>(std::size(text)), file.c_str());
		for (const wchar_t *c = text; *c; ++c)
			info.launcher += *c < 128 ? static_cast<char>(*c) : '?';
		if (!valid(info.launcher))
			return {};
		info.look = GetPrivateProfileIntW(L"Launcher", L"CheckUpdates", 0, file.c_str()) != 0;
		info.behind = !game.empty() && GetPrivateProfileIntW(L"Behind", game.c_str(), 0, file.c_str()) != 0;
		return info;
	}

	Notice due(const State &state, const std::string &toldUpdate, const std::string &toldFiles)
	{
		// One at a time: updating OptiShade comes first, and its Library then says which games need it too.
		if (!state.latest.empty())
			return state.latest != toldUpdate ? Notice::update : Notice::none;
		return state.behind && state.launcher != toldFiles ? Notice::files : Notice::none;
	}

	std::string ask_latest()
	{
		// Windows' own copy by its full path: a game folder can hold another mod's winhttp.dll.
		wchar_t system[MAX_PATH] = {};
		const UINT length = GetSystemDirectoryW(system, MAX_PATH);
		if (length == 0 || length >= MAX_PATH)
			return {};
		const HMODULE http = LoadLibraryExW((std::wstring(system) + L"\\winhttp.dll").c_str(), nullptr, LOAD_WITH_ALTERED_SEARCH_PATH);
		if (!http)
			return {};
		std::string latest;
		const auto open = reinterpret_cast<decltype(&WinHttpOpen)>(GetProcAddress(http, "WinHttpOpen"));
		const auto connect = reinterpret_cast<decltype(&WinHttpConnect)>(GetProcAddress(http, "WinHttpConnect"));
		const auto request = reinterpret_cast<decltype(&WinHttpOpenRequest)>(GetProcAddress(http, "WinHttpOpenRequest"));
		const auto option = reinterpret_cast<decltype(&WinHttpSetOption)>(GetProcAddress(http, "WinHttpSetOption"));
		const auto timeouts = reinterpret_cast<decltype(&WinHttpSetTimeouts)>(GetProcAddress(http, "WinHttpSetTimeouts"));
		const auto send = reinterpret_cast<decltype(&WinHttpSendRequest)>(GetProcAddress(http, "WinHttpSendRequest"));
		const auto receive = reinterpret_cast<decltype(&WinHttpReceiveResponse)>(GetProcAddress(http, "WinHttpReceiveResponse"));
		const auto header = reinterpret_cast<decltype(&WinHttpQueryHeaders)>(GetProcAddress(http, "WinHttpQueryHeaders"));
		const auto close = reinterpret_cast<decltype(&WinHttpCloseHandle)>(GetProcAddress(http, "WinHttpCloseHandle"));
		if (open && connect && request && option && timeouts && send && receive && header && close)
		{
			// GitHub sends this page on to the newest release's own page. Only that address is read; it isn't followed.
			const std::string repository = REPOSITORY;
			const std::wstring page = L"/" + std::wstring(repository.begin(), repository.end()) + L"/releases/latest";
			const HINTERNET session = open(L"OptiShade", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
			if (session)
				timeouts(session, 5000, 5000, 5000, 5000);
			const HINTERNET site = session ? connect(session, L"github.com", INTERNET_DEFAULT_HTTPS_PORT, 0) : nullptr;
			const HINTERNET ask = site ? request(site, L"HEAD", page.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE) : nullptr;
			DWORD never = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
			if (ask && option(ask, WINHTTP_OPTION_REDIRECT_POLICY, &never, sizeof(never))
				&& send(ask, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) && receive(ask, nullptr))
			{
				wchar_t address[300] = {};
				DWORD bytes = sizeof(address) - sizeof(wchar_t);
				if (header(ask, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, address, &bytes, WINHTTP_NO_HEADER_INDEX))
				{
					std::string narrow;
					for (const wchar_t *c = address; *c; ++c)
						narrow += *c < 128 ? static_cast<char>(*c) : '?';
					latest = version_in(narrow);
				}
			}
			for (const HINTERNET handle : { ask, site, session })
				if (handle)
					close(handle);
		}
		FreeLibrary(http);
		return latest;
	}

	bool finished(State &out)
	{
		const std::lock_guard<std::mutex> hold(s_lock);
		if (!s_ready)
			return false;
		s_ready = false;
		out = s_found;
		return true;
	}

#if defined(OPTISHADE_MENU_TEST)
	// Tests hand their own answer in and never go online.
	void start(const std::wstring &) {}
	void test_result(const State &state) { hand_over(state); }
#elif defined(OPTISHADE_HARNESS)
	void start(const std::wstring &) {}
#else
	void start(const std::wstring &game)
	{
		auto *argument = new std::wstring(game);
		if (const HANDLE thread = CreateThread(nullptr, 0, &run, argument, 0, nullptr))
			CloseHandle(thread);
		else
			delete argument;
	}
#endif
}
