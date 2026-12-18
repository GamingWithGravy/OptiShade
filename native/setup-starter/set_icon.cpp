// Packaging tool (not shipped): gives an .exe OptiShade's icon.
//
//   set-icon.exe <program.exe> <icon.ico>
//
// Removes the program's existing icons and adds every image from the .ico as
// one icon group, using Windows' own resource update functions.

#define WIN32_LEAN_AND_MEAN
#include <Windows.h>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include <utility>
#include <vector>

namespace
{
#pragma pack(push, 2)
	struct IconDirEntry { BYTE width, height, colors, reserved; WORD planes, bits; DWORD bytes, offset; };
	struct GroupEntry { BYTE width, height, colors, reserved; WORD planes, bits; DWORD bytes; WORD id; };
#pragma pack(pop)

	struct Existing { std::vector<std::pair<std::wstring, WORD>> groups, icons; };

	std::wstring name_of(LPCWSTR name)
	{
		return IS_INTRESOURCE(name) ? L"#" + std::to_wstring(reinterpret_cast<ULONG_PTR>(name)) : std::wstring(name);
	}

	LPCWSTR as_resource(const std::wstring &name)
	{
		return name[0] == L'#' ? MAKEINTRESOURCEW(std::stoi(name.substr(1))) : name.c_str();
	}

	BOOL CALLBACK on_language(HMODULE, LPCWSTR type, LPCWSTR name, WORD language, LONG_PTR param)
	{
		auto *found = reinterpret_cast<Existing *>(param);
		(type == RT_GROUP_ICON ? found->groups : found->icons).emplace_back(name_of(name), language);
		return TRUE;
	}

	BOOL CALLBACK on_name(HMODULE module, LPCWSTR type, LPWSTR name, LONG_PTR param)
	{
		EnumResourceLanguagesW(module, type, name, on_language, param);
		return TRUE;
	}
}

int wmain(int argc, wchar_t **argv)
{
	if (argc != 3)
	{
		std::fwprintf(stderr, L"usage: set-icon <program.exe> <icon.ico>\n");
		return 1;
	}
	std::ifstream in(argv[2], std::ios::binary);
	const std::vector<char> ico((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
	if (ico.size() < 6 || *reinterpret_cast<const WORD *>(&ico[2]) != 1)
	{
		std::fwprintf(stderr, L"not an .ico file\n");
		return 1;
	}
	const WORD count = *reinterpret_cast<const WORD *>(&ico[4]);
	if (ico.size() < 6 + count * sizeof(IconDirEntry))
		return 1;
	const auto *entries = reinterpret_cast<const IconDirEntry *>(&ico[6]);

	// Existing icons, found with the program loaded as data only.
	Existing existing;
	if (HMODULE module = LoadLibraryExW(argv[1], nullptr, LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE))
	{
		EnumResourceNamesW(module, RT_GROUP_ICON, on_name, reinterpret_cast<LONG_PTR>(&existing));
		EnumResourceNamesW(module, RT_ICON, on_name, reinterpret_cast<LONG_PTR>(&existing));
		FreeLibrary(module);
	}

	HANDLE update = BeginUpdateResourceW(argv[1], FALSE);
	if (!update)
	{
		std::fwprintf(stderr, L"can't open %s for update (%lu)\n", argv[1], GetLastError());
		return 1;
	}
	for (const auto &[name, language] : existing.groups)
		UpdateResourceW(update, RT_GROUP_ICON, as_resource(name), language, nullptr, 0);
	for (const auto &[name, language] : existing.icons)
		UpdateResourceW(update, RT_ICON, as_resource(name), language, nullptr, 0);

	const WORD language = MAKELANGID(LANG_NEUTRAL, SUBLANG_NEUTRAL);
	std::vector<char> group(6 + count * sizeof(GroupEntry));
	*reinterpret_cast<WORD *>(&group[2]) = 1;
	*reinterpret_cast<WORD *>(&group[4]) = count;
	for (WORD i = 0; i < count; ++i)
	{
		const IconDirEntry &entry = entries[i];
		if (static_cast<size_t>(entry.offset) + entry.bytes > ico.size())
			return 1;
		const WORD id = static_cast<WORD>(i + 1);
		UpdateResourceW(update, RT_ICON, MAKEINTRESOURCEW(id), language, const_cast<char *>(&ico[entry.offset]), entry.bytes);
		auto &out = reinterpret_cast<GroupEntry *>(&group[6])[i];
		out = { entry.width, entry.height, entry.colors, 0, entry.planes, entry.bits, entry.bytes, id };
	}
	UpdateResourceW(update, RT_GROUP_ICON, MAKEINTRESOURCEW(1), language, group.data(), static_cast<DWORD>(group.size()));
	if (!EndUpdateResourceW(update, FALSE))
	{
		std::fwprintf(stderr, L"update failed (%lu)\n", GetLastError());
		return 1;
	}
	std::wprintf(L"%s: %u icon images set\n", argv[1], count);
	return 0;
}
