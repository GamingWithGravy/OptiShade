// "OptiShade Setup.exe" and "Uninstall OptiShade.exe" (the same program under two names):
// starts OptiShade.exe from the same folder in setup or uninstall mode and exits. It exists
// so the package needs only one copy of the app.

#define WIN32_LEAN_AND_MEAN
#include <Windows.h>
#include <string>

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int)
{
	std::wstring self(MAX_PATH, L'\0');
	for (;;)
	{
		const DWORD length = GetModuleFileNameW(nullptr, self.data(), static_cast<DWORD>(self.size()));
		if (length == 0)
			return 1;
		if (length < self.size())
		{
			self.resize(length);
			break;
		}
		self.resize(self.size() * 2);
	}
	const std::wstring folder = self.substr(0, self.find_last_of(L'\\'));
	const std::wstring app = folder + L"\\OptiShade.exe";
	const bool uninstall = _wcsnicmp(self.c_str() + folder.size() + 1, L"Uninstall", 9) == 0;
	const wchar_t *title = uninstall ? L"Uninstall OptiShade" : L"OptiShade Setup";

	if (GetFileAttributesW(app.c_str()) == INVALID_FILE_ATTRIBUTES)
	{
		MessageBoxW(nullptr, uninstall ? L"OptiShade.exe isn't in this folder, so OptiShade can't uninstall itself. Your antivirus may have removed it. Run OptiShade Setup again, then uninstall." : L"OptiShade.exe isn't in this folder. Unzip the whole OptiShade download (and check your antivirus didn't remove it), then run OptiShade Setup again.", title, MB_OK | MB_ICONWARNING);
		return 1;
	}

	std::wstring command = L"\"" + app + (uninstall ? L"\" --uninstall" : L"\" --setup");
	STARTUPINFOW startup = { sizeof(startup) };
	PROCESS_INFORMATION process = {};
	if (!CreateProcessW(app.c_str(), command.data(), nullptr, nullptr, FALSE, 0, nullptr, folder.c_str(), &startup, &process))
	{
		MessageBoxW(nullptr, L"OptiShade couldn't start. Try running it again.", title, MB_OK | MB_ICONWARNING);
		return 1;
	}
	CloseHandle(process.hThread);
	CloseHandle(process.hProcess);
	return 0;
}
