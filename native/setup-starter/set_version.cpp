// Packaging tool (not shipped): gives an .exe OptiShade's own version information, the one Explorer's Details tab and
// other programs read (Electron's OptiShade.exe otherwise says it is Electron).
//
//   set-version.exe <program.exe> <version a.b.c> <file description> <original file name>
//
// Removes the program's existing version resources and adds one, using Windows' own resource update functions.

#define WIN32_LEAN_AND_MEAN
#include <Windows.h>
#include <cstdio>
#include <cwchar>
#include <string>
#include <utility>
#include <vector>

namespace
{
	// One block of the version resource: length, value length, type, key, then the value and child blocks, each on a
	// four-byte boundary (see VS_VERSIONINFO in the Windows documentation).
	struct Block
	{
		std::vector<BYTE> bytes;

		static void pad(std::vector<BYTE> &out)
		{
			while (out.size() % 4)
				out.push_back(0);
		}

		static Block make(const std::wstring &key, WORD type, const void *value, WORD valueBytes, WORD valueLength, const std::vector<Block> &children)
		{
			Block b;
			auto &out = b.bytes;
			out.resize(6);
			const auto *k = reinterpret_cast<const BYTE *>(key.c_str());
			out.insert(out.end(), k, k + (key.size() + 1) * sizeof(wchar_t));
			pad(out);
			if (valueBytes)
			{
				const auto *v = static_cast<const BYTE *>(value);
				out.insert(out.end(), v, v + valueBytes);
				pad(out);
			}
			for (const Block &child : children)
			{
				pad(out);
				out.insert(out.end(), child.bytes.begin(), child.bytes.end());
			}
			const WORD length = static_cast<WORD>(out.size());
			*reinterpret_cast<WORD *>(&out[0]) = length;
			*reinterpret_cast<WORD *>(&out[2]) = valueLength;
			*reinterpret_cast<WORD *>(&out[4]) = type;
			return b;
		}

		static Block text(const std::wstring &key, const std::wstring &value)
		{
			return make(key, 1, value.c_str(), static_cast<WORD>((value.size() + 1) * sizeof(wchar_t)), static_cast<WORD>(value.size() + 1), {});
		}
	};

	std::vector<std::pair<LPWSTR, WORD>> existing;

	BOOL CALLBACK on_language(HMODULE, LPCWSTR, LPCWSTR name, WORD language, LONG_PTR)
	{
		existing.emplace_back(IS_INTRESOURCE(name) ? const_cast<LPWSTR>(name) : _wcsdup(name), language);
		return TRUE;
	}

	BOOL CALLBACK on_name(HMODULE module, LPCWSTR type, LPWSTR name, LONG_PTR)
	{
		EnumResourceLanguagesW(module, type, name, on_language, 0);
		return TRUE;
	}
}

int wmain(int argc, wchar_t **argv)
{
	unsigned a = 0, b = 0, c = 0;
	if (argc != 5 || swscanf_s(argv[2], L"%u.%u.%u", &a, &b, &c) != 3)
	{
		std::fwprintf(stderr, L"usage: set-version <program.exe> <a.b.c> <file description> <original file name>\n");
		return 1;
	}
	const std::wstring version = std::to_wstring(a) + L"." + std::to_wstring(b) + L"." + std::to_wstring(c);

	VS_FIXEDFILEINFO fixed = {};
	fixed.dwSignature = 0xFEEF04BD;
	fixed.dwStrucVersion = 0x00010000;
	fixed.dwFileVersionMS = fixed.dwProductVersionMS = MAKELONG(b, a);
	fixed.dwFileVersionLS = fixed.dwProductVersionLS = MAKELONG(0, c);
	fixed.dwFileFlagsMask = VS_FFI_FILEFLAGSMASK;
	fixed.dwFileOS = VOS_NT_WINDOWS32;
	fixed.dwFileType = VFT_APP;

	const Block strings = Block::make(L"StringFileInfo", 1, nullptr, 0, 0, {
		Block::make(L"040904B0", 1, nullptr, 0, 0, {
			Block::text(L"CompanyName", L"OptiShade"),
			Block::text(L"FileDescription", argv[3]),
			Block::text(L"FileVersion", version),
			Block::text(L"InternalName", argv[4]),
			Block::text(L"LegalCopyright", L"OptiShade Licence; open-source parts keep their own licences"),
			Block::text(L"OriginalFilename", argv[4]),
			Block::text(L"ProductName", L"OptiShade"),
			Block::text(L"ProductVersion", version),
		}),
	});
	const DWORD translation = MAKELONG(0x0409, 0x04B0);
	const Block vars = Block::make(L"VarFileInfo", 1, nullptr, 0, 0, { Block::make(L"Translation", 0, &translation, sizeof(translation), sizeof(translation), {}) });
	const Block info = Block::make(L"VS_VERSION_INFO", 0, &fixed, sizeof(fixed), sizeof(fixed), { strings, vars });

	if (HMODULE module = LoadLibraryExW(argv[1], nullptr, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE))
	{
		EnumResourceNamesW(module, RT_VERSION, on_name, 0);
		FreeLibrary(module);
	}
	HANDLE update = BeginUpdateResourceW(argv[1], FALSE);
	if (!update)
	{
		std::fwprintf(stderr, L"can't open %ls (%lu)\n", argv[1], GetLastError());
		return 1;
	}
	bool ok = true;
	for (const auto &[name, language] : existing)
		ok = ok && UpdateResourceW(update, RT_VERSION, name, language, nullptr, 0);
	ok = ok && UpdateResourceW(update, RT_VERSION, MAKEINTRESOURCEW(VS_VERSION_INFO), MAKELANGID(LANG_ENGLISH, SUBLANG_ENGLISH_US), const_cast<BYTE *>(info.bytes.data()), static_cast<DWORD>(info.bytes.size()));
	if (!EndUpdateResourceW(update, ok ? FALSE : TRUE) || !ok)
	{
		std::fwprintf(stderr, L"can't write the version to %ls (%lu)\n", argv[1], GetLastError());
		return 1;
	}
	return 0;
}
