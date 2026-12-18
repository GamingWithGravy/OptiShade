#include "failures.h"

#include "i18n.h"
#include "looks.h"
#include "menu.h"
#include "toast.h"
#include "widgets.h"

#include <Windows.h>

#include <algorithm>
#include <cctype>
#include <cstdarg>
#include <cstdio>
#include <fstream>
#include <iterator>

namespace optishade
{
	namespace
	{
		constexpr std::uintmax_t MOST = 1024 * 1024; // a look is small; anything else isn't one

		std::string lower(std::string text)
		{
			std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
			return text;
		}

		std::string trim(const std::string &text)
		{
			const size_t from = text.find_first_not_of(" \t\r");
			return from == std::string::npos ? std::string() : text.substr(from, text.find_last_not_of(" \t\r") - from + 1);
		}

		// printf into a string, for translated text with parts filled in.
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
	}

	std::vector<std::string> effects_in_look(const std::string &text)
	{
		std::vector<std::string> found;
		for (size_t from = 0; from < text.size();)
		{
			const size_t end = (std::min)(text.find('\n', from), text.size());
			std::string line = text.substr(from, end - from);
			from = end + 1;
			if (line.starts_with("\xEF\xBB\xBF"))
				line.erase(0, 3);
			const size_t equals = line.find('=');
			if (equals == std::string::npos || lower(trim(line.substr(0, equals))) != "techniques")
				continue;
			for (size_t at = equals + 1; at <= line.size();)
			{
				const size_t comma = (std::min)(line.find(',', at), line.size());
				const std::string name = line.substr(at, comma - at);
				at = comma + 1;
				if (const size_t file = name.find('@'); file != std::string::npos)
					if (std::string effect = lower(trim(name.substr(file + 1))); !effect.empty() && std::find(found.begin(), found.end(), effect) == found.end())
						found.push_back(std::move(effect));
			}
			break;
		}
		return found;
	}

	std::wstring Failures::key(const std::filesystem::path &look)
	{
		std::wstring text = look.lexically_normal().make_preferred().wstring();
		std::transform(text.begin(), text.end(), text.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
		return text;
	}

	void Failures::update(Menu &menu, Effects &effects)
	{
		// While effects are being compiled, what was known stays.
		if (!effects.available() || effects.effects_loading())
			return;
		const std::vector<FailedEffect> &failed = effects.failed_effects();
		const bool same = failed.size() == _failed.size() && std::equal(failed.begin(), failed.end(), _failed.begin(), [](const FailedEffect &a, const FailedEffect &b) { return a.effect == b.effect && a.reason == b.reason; });
		const unsigned long long now = GetTickCount64();
		if (failed.empty())
		{
			_items.clear();
			_failed.clear();
			_looks.clear();
			_affected.clear();
			_known.clear();
			return;
		}
		if (same && now - _readAt < 2000)
			return;
		_readAt = now;
		_failed = failed;

		const std::filesystem::path folder = looks_folder(menu, effects);
		std::map<std::filesystem::path, Read> looks;
		for (const auto &path : list_looks(folder))
		{
			std::error_code ec;
			const auto changed = std::filesystem::last_write_time(path, ec);
			if (ec || std::filesystem::file_size(path, ec) > MOST || ec)
				continue;
			if (const auto it = _looks.find(path); it != _looks.end() && it->second.changed == changed)
			{
				looks.insert(*it);
				continue;
			}
			std::ifstream file(path, std::ios::binary);
			looks[path] = { changed, effects_in_look(std::string(std::istreambuf_iterator<char>(file), {})) };
		}
		_looks = std::move(looks);

		_items.clear();
		_affected.clear();
		std::string names;
		for (const FailedEffect &f : failed)
		{
			Item item { f.effect, f.reason, {} };
			for (const auto &[path, read] : _looks)
				if (std::find(read.effects.begin(), read.effects.end(), lower(f.effect)) != read.effects.end())
				{
					item.looks.push_back(path);
					std::string &list = _affected[key(path)];
					list += (list.empty() ? "" : ", ") + f.effect;
				}
			names += f.effect + "\n";
			_items.push_back(std::move(item));
		}
		// The ones that matter first: in this look, in any look, then the rest.
		const std::filesystem::path current = current_look(effects);
		const auto rank = [&](const Item &i) { return std::any_of(i.looks.begin(), i.looks.end(), [&](const auto &l) { return key(l) == key(current); }) ? 0 : i.looks.empty() ? 2 : 1; };
		std::stable_sort(_items.begin(), _items.end(), [&](const Item &a, const Item &b) { return rank(a) < rank(b); });

		// Said once for each set of failures, and only when a look uses one of them.
		if (names == _known)
			return;
		_known = names;
		const size_t used = static_cast<size_t>(std::count_if(_items.begin(), _items.end(), [](const Item &i) { return !i.looks.empty(); }));
		if (used == 0)
			return;
		const std::string title = used == 1 ? format(tr("%s failed to compile"), _items.front().effect.c_str())
			: format(trn("%zu effect your looks use failed to compile", "%zu effects your looks use failed to compile", static_cast<long long>(used)), used);
		toast::show(toast::Kind::warning, title, rank(_items.front()) == 0 ? tr("It's in the look you're using. See Image effects in the menu.") : tr("It's in one of your looks. See Image effects in the menu."));
	}

	std::string Failures::in_look(const std::filesystem::path &look) const
	{
		if (_affected.empty())
			return {};
		const auto it = _affected.find(key(look));
		return it == _affected.end() ? std::string() : it->second;
	}

	std::string Failures::used_by(const Item &item, const std::filesystem::path &current, const std::filesystem::path &folder) const
	{
		if (item.looks.empty())
			return tr("None of your looks use it.");
		std::string text;
		const std::wstring now = key(current);
		bool here = false;
		size_t others = 0;
		for (const auto &look : item.looks)
		{
			if (key(look) == now)
			{
				here = true;
				continue;
			}
			if (++others <= 4)
				text += (text.empty() ? "" : ", ") + look_label(look, folder);
		}
		// The looks' names joined with ", " (names aren't translated); the words around them in the menu's language.
		if (others > 4)
			text = format(trn("%s and %zu more", "%s and %zu more", static_cast<long long>(others - 4)), text.c_str(), others - 4);
		return here ? (text.empty() ? std::string(tr("Used by this look.")) : format(tr("Used by this look, and %s."), text.c_str())) : format(tr("Used by %s."), text.c_str());
	}

	void push_failed_color()
	{
		ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
	}

	void pop_failed_color()
	{
		ImGui::PopStyleColor();
	}

	void draw_failures(Menu &menu, Effects &effects)
	{
		const Failures &failures = menu.failures;
		if (!failures.any())
			return;
		const std::filesystem::path current = current_look(effects);
		const std::filesystem::path folder = looks_folder(menu, effects);
		const size_t count = failures.items().size();
		const std::string heading = format(trn("%zu effect failed to compile", "%zu effects failed to compile", static_cast<long long>(count)), count);
		ui::card("##failed", heading.c_str(), tr("These won't run, but everything else will. Your looks keep them for when they're fixed."), [&] {
			bool first = true;
			for (const Failures::Item &item : failures.items())
			{
				if (!first)
					ImGui::Separator();
				first = false;
				ImGui::PushID(item.effect.c_str());
				push_failed_color();
				ImGui::TextUnformatted(item.effect.c_str());
				ImGui::PopStyleColor();
				ImGui::PushStyleColor(ImGuiCol_Text, item.looks.empty() ? ui::colors().muted : ui::colors().warn);
				ImGui::PushTextWrapPos(0.0f);
				ImGui::TextUnformatted(failures.used_by(item, current, folder).c_str());
				ImGui::PopTextWrapPos();
				ImGui::PopStyleColor();
				if (!item.reason.empty())
					ui::note(item.reason.c_str());
				ImGui::PopID();
			}
			ImGui::Separator();
			ui::setting_row(tr("Try again"), tr("Once you've fixed or replaced the file."), [&] {
				const std::string reloadLabel = std::string(tr("Reload effects")) + "###reloadeffects";
				if (ui::button(reloadLabel.c_str(), ImVec2(-1.0f, 0)))
				{
					if (menu.lookChanged)
						menu.save_look(effects);
					menu.lookChanged = false;
					effects.reload();
					toast::show(toast::Kind::info, tr("Reloading effects"));
				}
			}, 0.4f);
		});
	}
}
