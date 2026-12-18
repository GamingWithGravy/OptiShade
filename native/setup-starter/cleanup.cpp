// "OptiShade Cleanup.exe": finishes uninstalling, or applies an update, once OptiShade has closed.
//
//   OptiShade Cleanup.exe <plan file>
//   OptiShade Cleanup.exe --admin   starts OptiShade again with Windows' administrator prompt (for a game
//                                   under Program Files), only when the user asked for it
//   OptiShade Cleanup.exe --close-in <folder>
//                                   closes the programs running from that folder (Setup, for an older
//                                   OptiShade the user asked it to close): each is asked to close first, as
//                                   its window's X would, and ended only if it's still running 4 seconds later.
//                                   Exit code 0: none left running; 2: some couldn't be closed.
//
// The plan file (UTF-8, one entry per line) is written by the uninstaller:
//   W <pid>            wait for this process to exit
//   F <full path>      delete this file
//   D <full path>      remove this folder if it's empty
//   T <full path>      remove this folder and everything in it (only OptiShade 1.0's data folder)
//   C <from>\t<to>      update: put this checked file in place of the installed one
//   S <full path>      update: start OptiShade again when done
//
// An update replaces every C file first, keeping the old copies; if any can't be
// replaced, every old copy is put back and nothing else changes. Only after all of
// them are in place are the old copies, and the F and D entries, removed.
//
// It has no window. It first starts a fresh copy of itself that doesn't share the
// uninstaller's process group or open handles, so closing the uninstaller can't
// stop it. It deletes only what the plan lists, retries files that are briefly in
// use, deletes the plan, and writes a log beside the plan only if something was left.

#define WIN32_LEAN_AND_MEAN
#include <Windows.h>
#include <TlHelp32.h>
#include <shellapi.h>
#pragma comment(lib, "shell32.lib")
#include <filesystem>
#include <fstream>
#include <string>
#include <algorithm>
#include <vector>

namespace fs = std::filesystem;

namespace
{
	const wchar_t *DATA_FOLDER_NAME = L"OptiShade 1.0";
	// Inside it: what was kept from the older release (packages/previous-release keptDir).
	const wchar_t *OLDER_RELEASE_FOLDER = L"Older OptiShade";

	std::wstring widen(const std::string &text)
	{
		if (text.empty())
			return {};
		const int length = MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
		std::wstring out(length, L'\0');
		MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), length);
		return out;
	}

	std::wstring self_path()
	{
		std::wstring path(MAX_PATH, L'\0');
		for (;;)
		{
			const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
			if (length < path.size())
			{
				path.resize(length);
				return path;
			}
			path.resize(path.size() * 2);
		}
	}

	// Only a running OptiShade the plan is about: another copy (or the public release) has nothing to do with it.
	bool in_plan(DWORD pid, const std::vector<std::pair<char, std::wstring>> &steps)
	{
		const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
		if (process == nullptr)
			return true; // can't be told: it is waited for
		std::wstring path(32768, L'\0');
		DWORD length = static_cast<DWORD>(path.size());
		const BOOL known = QueryFullProcessImageNameW(process, 0, path.data(), &length);
		CloseHandle(process);
		if (!known)
			return true;
		path.resize(length);
		return std::any_of(steps.begin(), steps.end(), [&](const auto &step) {
			const size_t tab = step.second.find(L'\t');
			const std::wstring file = step.first == 'C' && tab != std::wstring::npos ? step.second.substr(tab + 1) : step.second;
			return (step.first == 'F' || step.first == 'C' || step.first == 'S') && _wcsicmp(file.c_str(), path.c_str()) == 0;
		});
	}

	bool optishade_running(const std::vector<std::pair<char, std::wstring>> &steps)
	{
		HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
		if (snapshot == INVALID_HANDLE_VALUE)
			return false;
		PROCESSENTRY32W entry = { sizeof(entry) };
		bool found = false;
		for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry))
		{
			if (_wcsicmp(entry.szExeFile, L"OptiShade.exe") == 0 && in_plan(entry.th32ProcessID, steps))
			{
				found = true;
				break;
			}
		}
		CloseHandle(snapshot);
		return found;
	}

	// Retries for a few seconds: antivirus scans and closing processes hold files briefly.
	bool with_retries(const auto &action)
	{
		for (int attempt = 0; attempt < 25; ++attempt)
		{
			if (action())
				return true;
			Sleep(200);
		}
		return false;
	}

	bool delete_file(const std::wstring &path)
	{
		return with_retries([&] {
			if (DeleteFileW(path.c_str()))
				return true;
			const DWORD error = GetLastError();
			return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND;
		});
	}

	bool remove_empty_folder(const std::wstring &path)
	{
		std::error_code ec;
		if (!fs::exists(path, ec))
			return true;
		if (!fs::is_empty(path, ec))
			return true; // something that isn't OptiShade's is in it: leave it
		return with_retries([&] { return RemoveDirectoryW(path.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND; });
	}

	bool remove_tree(const std::wstring &path)
	{
		// Only OptiShade 1.0's own data folder is ever removed whole.
		if (_wcsicmp(fs::path(path).filename().c_str(), DATA_FOLDER_NAME) != 0)
			return false;
		// What was kept from the older OptiShade release (its backups of NVIDIA settings and the files its mods
		// replaced, its game settings) is the only copy there is: it stays, with everything else of 1.0's gone.
		std::error_code probe;
		if (!fs::exists(fs::path(path) / OLDER_RELEASE_FOLDER, probe))
			return with_retries([&] {
				std::error_code ec;
				fs::remove_all(path, ec);
				return !fs::exists(path, ec);
			});
		return with_retries([&] {
			std::error_code ec;
			bool done = true;
			for (const auto &entry : fs::directory_iterator(path, ec))
			{
				if (_wcsicmp(entry.path().filename().c_str(), OLDER_RELEASE_FOLDER) == 0)
					continue;
				std::error_code one;
				fs::remove_all(entry.path(), one);
				if (fs::exists(entry.path(), one))
					done = false;
			}
			return done && !ec;
		});
	}

	const wchar_t *OLD_SUFFIX = L".optishade-old";

	// Puts one updated file in place, keeping the old one beside it for a rollback.
	bool replace_file(const std::wstring &from, const std::wstring &to, bool &hadOld)
	{
		std::error_code ec;
		hadOld = fs::exists(to, ec);
		const std::wstring old = to + OLD_SUFFIX;
		if (hadOld)
		{
			DeleteFileW(old.c_str());
			if (!with_retries([&] { return MoveFileExW(to.c_str(), old.c_str(), MOVEFILE_REPLACE_EXISTING) != 0; }))
				return false;
		}
		fs::create_directories(fs::path(to).parent_path(), ec);
		if (with_retries([&] { return CopyFileW(from.c_str(), to.c_str(), FALSE) != 0; }))
			return true;
		if (hadOld)
			MoveFileExW(old.c_str(), to.c_str(), MOVEFILE_REPLACE_EXISTING);
		return false;
	}

	void start(const std::wstring &exe)
	{
		STARTUPINFOW startup = { sizeof(startup) };
		PROCESS_INFORMATION process = {};
		std::wstring command = L"\"" + exe + L"\"";
		const std::wstring folder = fs::path(exe).parent_path().wstring();
		if (CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, DETACHED_PROCESS, nullptr, folder.c_str(), &startup, &process))
		{
			CloseHandle(process.hThread);
			CloseHandle(process.hProcess);
		}
	}

	// Starts a fresh copy of this program, outside the uninstaller's process group
	// and without its handles, then lets this one exit.
	bool relaunch_detached(const std::wstring &plan)
	{
		const std::wstring exe = self_path();
		std::wstring command = L"\"" + exe + L"\" --run \"" + plan + L"\"";
		STARTUPINFOW startup = { sizeof(startup) };
		PROCESS_INFORMATION process = {};
		const DWORD flags = DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;
		BOOL ok = CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, flags | CREATE_BREAKAWAY_FROM_JOB, nullptr, nullptr, &startup, &process);
		if (!ok) // not allowed to leave the job: start it normally instead
			ok = CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, FALSE, flags, nullptr, nullptr, &startup, &process);
		if (!ok)
			return false;
		CloseHandle(process.hThread);
		CloseHandle(process.hProcess);
		return true;
	}

	int run(const std::wstring &plan)
	{
		std::ifstream in{ fs::path(plan) };
		if (!in)
			return 1;
		std::vector<std::pair<char, std::wstring>> steps;
		for (std::string line; std::getline(in, line);)
		{
			if (!line.empty() && line.back() == '\r')
				line.pop_back();
			if (line.size() > 2 && line[1] == ' ')
				steps.emplace_back(line[0], widen(line.substr(2)));
		}
		in.close();

		// 1. Wait for the uninstaller, then for any OptiShade helper processes (a minute at most each).
		for (const auto &[kind, value] : steps)
		{
			if (kind != 'W')
				continue;
			if (HANDLE process = OpenProcess(SYNCHRONIZE, FALSE, static_cast<DWORD>(_wtoi(value.c_str()))))
			{
				WaitForSingleObject(process, 60'000);
				CloseHandle(process);
			}
		}
		for (int waited = 0; waited < 60 && optishade_running(steps); ++waited)
			Sleep(1000);

		// 2. An update: every new file in place, or none of them.
		std::vector<std::wstring> left;
		bool rolledBack = false;
		{
			std::vector<std::pair<std::wstring, bool>> placed; // installed path, had an old copy
			for (const auto &[kind, value] : steps)
			{
				if (kind != 'C')
					continue;
				const size_t tab = value.find(L'\t');
				if (tab == std::wstring::npos)
					continue;
				const std::wstring from = value.substr(0, tab);
				const std::wstring to = value.substr(tab + 1);
				bool hadOld = false;
				if (replace_file(from, to, hadOld))
				{
					placed.emplace_back(to, hadOld);
					continue;
				}
				left.push_back(to);
				rolledBack = true;
				for (auto it = placed.rbegin(); it != placed.rend(); ++it)
				{
					if (it->second)
						MoveFileExW((it->first + OLD_SUFFIX).c_str(), it->first.c_str(), MOVEFILE_REPLACE_EXISTING);
					else
						DeleteFileW(it->first.c_str());
				}
				break;
			}
			if (!rolledBack)
				for (const auto &[path, hadOld] : placed)
					if (hadOld)
						delete_file(path + OLD_SUFFIX);
		}

		// 3. Files, then empty folders (the plan lists them deepest first), then the data folder.
		if (rolledBack)
			steps.erase(std::remove_if(steps.begin(), steps.end(), [](const auto &step) { return step.first == 'F' || step.first == 'D' || step.first == 'T'; }), steps.end());
		for (const auto &[kind, value] : steps)
			if (kind == 'F' && !delete_file(value))
				left.push_back(value);
		for (const auto &[kind, value] : steps)
			if (kind == 'D' && !remove_empty_folder(value))
				left.push_back(value);
		for (const auto &[kind, value] : steps)
			if (kind == 'T' && !remove_tree(value))
				left.push_back(value);

		// 4. An update starts OptiShade again (the old version, after a rollback).
		for (const auto &[kind, value] : steps)
			if (kind == 'S')
				start(value);

		DeleteFileW(plan.c_str());
		if (!left.empty())
		{
			std::wofstream log{ fs::path(plan).replace_extension(L".log") };
			log << (rolledBack ? L"OptiShade 1.0 update: this file couldn't be replaced, so the update was undone and the version you had is kept.\n" : L"OptiShade 1.0 uninstall: these couldn't be removed. Delete them yourself if you like.\n");
			for (const auto &item : left)
				log << item << L'\n';
		}
		return left.empty() ? 0 : 2;
	}
}

// Starts this install's own OptiShade.exe (two folders up) as administrator. 0 when the user agreed.
// The programs running from inside a folder, by their full path (never by name: OptiShade 1.0 and the older release
// share OptiShade.exe). This program itself is never one of them.
static std::vector<DWORD> running_in(const std::wstring &folder)
{
	std::vector<DWORD> found;
	std::wstring prefix = fs::path(folder).lexically_normal().wstring();
	while (!prefix.empty() && (prefix.back() == L'\\' || prefix.back() == L'/'))
		prefix.pop_back();
	if (prefix.size() < 4)
		return found;
	prefix += L'\\';
	HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
	if (snapshot == INVALID_HANDLE_VALUE)
		return found;
	PROCESSENTRY32W entry { sizeof(entry) };
	for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry))
	{
		if (entry.th32ProcessID == GetCurrentProcessId() || entry.th32ProcessID == 0)
			continue;
		HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, entry.th32ProcessID);
		if (!process)
			continue;
		wchar_t image[MAX_PATH * 4] = {};
		DWORD size = static_cast<DWORD>(std::size(image));
		if (QueryFullProcessImageNameW(process, 0, image, &size) && size > prefix.size() && CompareStringOrdinal(image, static_cast<int>(prefix.size()), prefix.c_str(), static_cast<int>(prefix.size()), TRUE) == CSTR_EQUAL)
			found.push_back(entry.th32ProcessID);
		CloseHandle(process);
	}
	CloseHandle(snapshot);
	return found;
}

static BOOL CALLBACK ask_to_close(HWND window, LPARAM pid)
{
	DWORD owner = 0;
	GetWindowThreadProcessId(window, &owner);
	if (owner == static_cast<DWORD>(pid))
		PostMessageW(window, WM_CLOSE, 0, 0);
	return TRUE;
}

static int close_in(const std::wstring &folder)
{
	auto running = running_in(folder);
	for (DWORD pid : running)
		EnumWindows(ask_to_close, static_cast<LPARAM>(pid));
	for (int waited = 0; waited < 40 && !running_in(folder).empty(); ++waited)
		Sleep(100);
	for (DWORD pid : running_in(folder))
	{
		HANDLE process = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, pid);
		if (!process)
			continue;
		TerminateProcess(process, 0);
		WaitForSingleObject(process, 3000);
		CloseHandle(process);
	}
	return running_in(folder).empty() ? 0 : 2;
}

static int start_as_admin()
{
	const fs::path exe = fs::path(self_path()).parent_path().parent_path().parent_path() / L"OptiShade.exe";
	SHELLEXECUTEINFOW info = { sizeof(info) };
	info.fMask = SEE_MASK_NOASYNC;
	info.lpVerb = L"runas";
	info.lpFile = exe.c_str();
	const std::wstring folder = exe.parent_path().wstring();
	info.lpDirectory = folder.c_str();
	info.nShow = SW_SHOWNORMAL;
	return ShellExecuteExW(&info) ? 0 : 1;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int)
{
	int argc = 0;
	wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
	if (!argv)
		return 1;
	int result = 1;
	if (argc == 2 && wcscmp(argv[1], L"--admin") == 0)
		result = start_as_admin();
	else if (argc == 3 && wcscmp(argv[1], L"--close-in") == 0)
		result = close_in(argv[2]);
	else if (argc == 3 && wcscmp(argv[1], L"--run") == 0)
		result = run(argv[2]);
	else if (argc == 2)
		result = relaunch_detached(argv[1]) ? 0 : run(argv[1]);
	LocalFree(argv);
	return result;
}
