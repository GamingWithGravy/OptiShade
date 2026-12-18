// "OptiShade Setup <version>.exe": the whole download in one file. It checks and unpacks what is
// behind it into a temporary folder with Windows' own tar.exe, runs OptiShade Setup from there,
// waits for it to close and removes the folder. Nothing else runs or stays.
//
// Behind the program (its PE sections, so a signature added later doesn't move it):
//   8 bytes "OPTISHD1", 8 bytes size of the zip, 32 bytes its SHA-256, then the zip.

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <bcrypt.h>
#include <shellapi.h>
#pragma comment(lib, "bcrypt.lib")
#pragma comment(lib, "shell32.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>
#include <vector>

namespace fs = std::filesystem;

namespace
{
	std::atomic<int> g_percent = 0;      // of checking and copying
	std::atomic<bool> g_unpacking = false;
	std::atomic<bool> g_hidden = false;  // Setup's own window is open
	std::wstring g_error;
	HWND g_window = nullptr;

	std::wstring self_path()
	{
		std::wstring path(32768, L'\0');
		path.resize(GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size())));
		return path;
	}

	// Where the program itself ends in its file.
	std::uint64_t end_of_program(std::ifstream &file)
	{
		IMAGE_DOS_HEADER dos = {};
		file.seekg(0);
		file.read(reinterpret_cast<char *>(&dos), sizeof(dos));
		IMAGE_NT_HEADERS64 nt = {};
		file.seekg(dos.e_lfanew);
		file.read(reinterpret_cast<char *>(&nt), sizeof(nt));
		if (!file || dos.e_magic != IMAGE_DOS_SIGNATURE || nt.Signature != IMAGE_NT_SIGNATURE)
			return 0;
		file.seekg(dos.e_lfanew + static_cast<std::streamoff>(sizeof(DWORD) + sizeof(IMAGE_FILE_HEADER) + nt.FileHeader.SizeOfOptionalHeader));
		std::uint64_t end = 0;
		for (WORD i = 0; i < nt.FileHeader.NumberOfSections; ++i)
		{
			IMAGE_SECTION_HEADER section = {};
			file.read(reinterpret_cast<char *>(&section), sizeof(section));
			end = std::max<std::uint64_t>(end, static_cast<std::uint64_t>(section.PointerToRawData) + section.SizeOfRawData);
		}
		return file ? end : 0;
	}

	// Copies the zip out, checking it on the way.
	bool copy_checked(const fs::path &to)
	{
		std::ifstream in(self_path(), std::ios::binary);
		const std::uint64_t start = end_of_program(in);
		char magic[8] = {};
		std::uint64_t size = 0;
		unsigned char wanted[32] = {};
		in.seekg(static_cast<std::streamoff>(start));
		in.read(magic, sizeof(magic));
		in.read(reinterpret_cast<char *>(&size), sizeof(size));
		in.read(reinterpret_cast<char *>(wanted), sizeof(wanted));
		if (!in || start == 0 || memcmp(magic, "OPTISHD1", 8) != 0)
		{
			g_error = L"This download is incomplete. Download OptiShade Setup again.";
			return false;
		}
		std::error_code ec;
		const auto space = fs::space(to.parent_path(), ec);
		if (!ec && space.available < size * 4)
		{
			g_error = L"There isn't enough free space for Setup's temporary files. It needs about " + std::to_wstring(size * 4 / 1048576) + L" MB free on the drive Windows uses for temporary files.";
			return false;
		}

		BCRYPT_ALG_HANDLE algorithm = nullptr;
		BCRYPT_HASH_HANDLE hash = nullptr;
		BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_SHA256_ALGORITHM, nullptr, 0);
		BCryptCreateHash(algorithm, &hash, nullptr, 0, nullptr, 0, 0);
		std::ofstream out(to, std::ios::binary | std::ios::trunc);
		std::vector<char> buffer(4 << 20);
		std::uint64_t left = size;
		while (left > 0 && in && out)
		{
			const auto part = static_cast<std::streamsize>(std::min<std::uint64_t>(left, buffer.size()));
			in.read(buffer.data(), part);
			if (in.gcount() != part)
				break;
			BCryptHashData(hash, reinterpret_cast<PUCHAR>(buffer.data()), static_cast<ULONG>(part), 0);
			out.write(buffer.data(), part);
			left -= static_cast<std::uint64_t>(part);
			g_percent = static_cast<int>((size - left) * 100 / size);
		}
		out.close();
		unsigned char got[32] = {};
		BCryptFinishHash(hash, got, sizeof(got), 0);
		BCryptDestroyHash(hash);
		BCryptCloseAlgorithmProvider(algorithm, 0);
		if (left != 0 || memcmp(got, wanted, sizeof(got)) != 0)
		{
			g_error = left != 0 && in ? L"OptiShade Setup couldn't write its temporary files. Make sure there's free space, then try again." : L"This download is damaged. Download OptiShade Setup again.";
			return false;
		}
		if (!out)
		{
			g_error = L"OptiShade Setup couldn't write its temporary files. Make sure there's free space, then try again.";
			return false;
		}
		return true;
	}

	// Runs a program and waits. Returns its exit code, or -1 when it couldn't start.
	int run(std::wstring command, const fs::path &folder, DWORD flags)
	{
		STARTUPINFOW startup = { sizeof(startup) };
		PROCESS_INFORMATION process = {};
		if (!CreateProcessW(nullptr, command.data(), nullptr, nullptr, FALSE, flags, nullptr, folder.c_str(), &startup, &process))
			return -1;
		CloseHandle(process.hThread);
		if (flags == 0)
			AllowSetForegroundWindow(process.dwProcessId);
		WaitForSingleObject(process.hProcess, INFINITE);
		DWORD code = 1;
		GetExitCodeProcess(process.hProcess, &code);
		CloseHandle(process.hProcess);
		return static_cast<int>(code);
	}

	// Only the folder this made, by its own name, in the temporary folder.
	void remove_work(const fs::path &work)
	{
		if (work.filename().wstring().rfind(L"OptiShade Setup ", 0) != 0)
			return;
		for (int attempt = 0; attempt < 40; ++attempt)
		{
			std::error_code ec;
			fs::remove_all(work, ec);
			if (!fs::exists(work, ec))
				return;
			Sleep(250); // antivirus or a closing process still has a file
		}
	}

	void work_thread()
	{
		wchar_t temp[MAX_PATH + 1] = {};
		GetTempPathW(MAX_PATH, temp);
		const fs::path work = fs::path(temp) / (L"OptiShade Setup " + std::to_wstring(GetCurrentProcessId()));
		std::error_code ec;
		fs::create_directories(work, ec);
		const fs::path zip = work / L"optishade.zip";
		if (ec)
			g_error = L"OptiShade Setup couldn't create its temporary folder. Try again.";
		else if (copy_checked(zip))
		{
			g_unpacking = true;
			wchar_t system[MAX_PATH + 1] = {};
			GetSystemDirectoryW(system, MAX_PATH);
			const fs::path tar = fs::path(system) / L"tar.exe";
			// Run in the folder, with no paths: tar.exe reads the paths it is given in Windows' older code page, so a user
			// name with letters outside it (Chinese, Cyrillic, Polish on an English Windows) would stop it opening Temp.
			const int code = run(L"\"" + tar.wstring() + L"\" -x -f " + zip.filename().wstring(), work, CREATE_NO_WINDOW);
			fs::remove(zip, ec);
			const fs::path app = work / L"OptiShade" / L"OptiShade.exe";
			if (code != 0)
				g_error = L"OptiShade Setup couldn't unpack its files. Your antivirus may have blocked it. Check its quarantine (for Microsoft Defender, Windows Security > Protection history), then try again.";
			else if (!fs::exists(app, ec))
				g_error = L"OptiShade.exe disappeared after it was unpacked, so your antivirus most likely removed it. Allow it in your antivirus quarantine (for Microsoft Defender, Windows Security > Protection history), then try again.";
			else
			{
				g_hidden = true;
				PostMessageW(g_window, WM_APP, 0, 0);
				if (run(L"\"" + app.wstring() + L"\" --setup", app.parent_path(), 0) == -1)
					g_error = L"OptiShade Setup couldn't start. Your antivirus may have blocked it.";
			}
		}
		SetCurrentDirectoryW(temp);
		remove_work(work);
		PostMessageW(g_window, WM_CLOSE, 0, 0);
	}

	LRESULT CALLBACK window_proc(HWND window, UINT message, WPARAM wide, LPARAM low)
	{
		switch (message)
		{
		case WM_APP:
			ShowWindow(window, SW_HIDE);
			return 0;
		case WM_TIMER:
			if (!g_hidden)
				InvalidateRect(window, nullptr, FALSE);
			return 0;
		case WM_ERASEBKGND:
			return 1;
		case WM_PAINT:
		{
			PAINTSTRUCT paint = {};
			const HDC screen = BeginPaint(window, &paint);
			RECT area = {};
			GetClientRect(window, &area);
			const HDC dc = CreateCompatibleDC(screen);
			const HBITMAP bitmap = CreateCompatibleBitmap(screen, area.right, area.bottom);
			const HGDIOBJ oldBitmap = SelectObject(dc, bitmap);
			// The launcher's studio colours: a near-black side strip with an orchid line, then a deep plum stage.
			const HBRUSH back = CreateSolidBrush(RGB(22, 17, 30)), side = CreateSolidBrush(RGB(11, 9, 16)), sideLine = CreateSolidBrush(RGB(138, 102, 255)), track = CreateSolidBrush(RGB(42, 33, 56)), bar = CreateSolidBrush(RGB(214, 131, 255));
			FillRect(dc, &area, back);
			SetBkMode(dc, TRANSPARENT);
			const int scale = static_cast<int>(GetDpiForWindow(window));
			const auto px = [&](int value) { return MulDiv(value, scale, 96); };
			RECT strip = { 0, 0, px(40), area.bottom };
			FillRect(dc, &strip, side);
			RECT stripLine = { px(19), px(18), px(21), area.bottom - px(18) };
			FillRect(dc, &stripLine, sideLine);
			const HFONT big = CreateFontW(-px(22), 0, 0, 0, FW_BOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Bahnschrift");
			const HFONT small = CreateFontW(-px(13), 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
			const HGDIOBJ oldFont = SelectObject(dc, big);
			SetTextColor(dc, RGB(247, 242, 255));
			RECT title = { px(62), px(26), area.right - px(28), px(60) };
			DrawTextW(dc, L"OptiShade Setup", -1, &title, DT_LEFT | DT_SINGLELINE);
			SelectObject(dc, small);
			SetTextColor(dc, RGB(188, 174, 205));
			RECT text = { px(62), px(62), area.right - px(28), px(86) };
			const std::wstring line = g_unpacking ? L"Unpacking\x2026" : L"Checking the download\x2026 " + std::to_wstring(g_percent.load()) + L"%";
			DrawTextW(dc, line.c_str(), -1, &text, DT_LEFT | DT_SINGLELINE);
			RECT rail = { px(62), px(98), area.right - px(28), px(104) };
			FillRect(dc, &rail, track);
			RECT fill = rail;
			const int width = rail.right - rail.left;
			if (g_unpacking)
			{
				const int at = static_cast<int>((GetTickCount64() / 6) % static_cast<ULONGLONG>(width + width / 3)) - width / 3;
				fill.left = rail.left + std::max(0, at);
				fill.right = rail.left + std::min(width, at + width / 3);
			}
			else
				fill.right = rail.left + width * g_percent.load() / 100;
			FillRect(dc, &fill, bar);
			BitBlt(screen, 0, 0, area.right, area.bottom, dc, 0, 0, SRCCOPY);
			SelectObject(dc, oldFont);
			SelectObject(dc, oldBitmap);
			for (const HGDIOBJ object : { static_cast<HGDIOBJ>(big), static_cast<HGDIOBJ>(small), static_cast<HGDIOBJ>(back), static_cast<HGDIOBJ>(side), static_cast<HGDIOBJ>(sideLine), static_cast<HGDIOBJ>(track), static_cast<HGDIOBJ>(bar), static_cast<HGDIOBJ>(bitmap) })
				DeleteObject(object);
			DeleteDC(dc);
			EndPaint(window, &paint);
			return 0;
		}
		case WM_CLOSE:
			DestroyWindow(window);
			return 0;
		case WM_DESTROY:
			PostQuitMessage(0);
			return 0;
		default:
			return DefWindowProcW(window, message, wide, low);
		}
	}
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR, int)
{
	SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
	WNDCLASSW type = {};
	type.lpfnWndProc = window_proc;
	type.hInstance = instance;
	type.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(1));
	type.hCursor = LoadCursorW(nullptr, IDC_ARROW);
	type.lpszClassName = L"OptiShadeSingleInstaller";
	RegisterClassW(&type);
	const int dpi = static_cast<int>(GetDpiForSystem());
	const int width = MulDiv(420, dpi, 96), height = MulDiv(132, dpi, 96);
	g_window = CreateWindowExW(0, type.lpszClassName, L"OptiShade Setup", WS_POPUP, (GetSystemMetrics(SM_CXSCREEN) - width) / 2, (GetSystemMetrics(SM_CYSCREEN) - height) / 2, width, height, nullptr, nullptr, instance, nullptr);
	if (!g_window)
		return 1;
	ShowWindow(g_window, SW_SHOW);
	SetTimer(g_window, 1, 33, nullptr);
	std::thread worker(work_thread);
	MSG message = {};
	while (GetMessageW(&message, nullptr, 0, 0) > 0)
	{
		TranslateMessage(&message);
		DispatchMessageW(&message);
	}
	worker.join();
	if (!g_error.empty())
		MessageBoxW(nullptr, g_error.c_str(), L"OptiShade Setup", MB_OK | MB_ICONWARNING);
	return g_error.empty() ? 0 : 1;
}
