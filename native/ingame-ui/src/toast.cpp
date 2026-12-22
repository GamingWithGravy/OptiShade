#include "toast.h"
#include "widgets.h"
#include "splash.h"

#include <algorithm>
#include <chrono>
#include <deque>
#include <mutex>

namespace optishade::toast
{
	namespace
	{
		struct Entry
		{
			Kind kind;
			std::string title;
			std::string detail;
			std::chrono::steady_clock::time_point shown;
			float seconds;      // time on screen
			bool top = false;   // at the top in the middle, where snapshot notices always were
		};

		constexpr float FADE = 0.3f;   // fade in and out
		constexpr size_t MAX_SHOWN = 4;

		std::mutex s_lock;
		std::deque<Entry> s_entries;
	}

	void show(Kind kind, std::string title, std::string detail, bool top)
	{
		std::lock_guard<std::mutex> lock(s_lock);
		const float time = seconds(title, detail);
		s_entries.push_back({ kind, std::move(title), std::move(detail), std::chrono::steady_clock::now(), time, top });
		while (s_entries.size() > MAX_SHOWN)
			s_entries.pop_front();
	}

	bool active()
	{
		std::lock_guard<std::mutex> lock(s_lock);
		return !s_entries.empty();
	}

	void draw()
	{
		std::deque<Entry> entries;
		{
			std::lock_guard<std::mutex> lock(s_lock);
			const auto now = std::chrono::steady_clock::now();
			// A short one can be done before a longer one that came first.
			std::erase_if(s_entries, [&](const Entry &e) { return std::chrono::duration<float>(now - e.shown).count() > e.seconds; });
			entries = s_entries;
		}
		if (entries.empty())
			return;

		const Palette &c = ui::colors();
		const ImVec2 display = ImGui::GetIO().DisplaySize;
		const float u = ImGui::GetFontSize();
		const float width = std::min(u * 20.0f, display.x * 0.4f);
		ImDrawList *draw = ImGui::GetForegroundDrawList();
		float bottom = display.y - u * 1.5f;
		float topEdge = splash::active() && splash::bottom() > 0.0f ? splash::bottom() + u * 0.6f : u * 1.5f;
		const auto now = std::chrono::steady_clock::now();

		// Newest at the bottom, older ones stacked above.
		for (auto it = entries.rbegin(); it != entries.rend(); ++it)
		{
			const float age = std::chrono::duration<float>(now - it->shown).count();
			const float alpha = std::clamp(std::min(age, it->seconds - age) / FADE, 0.0f, 1.0f);
			const float slide = (1.0f - alpha) * u * 0.8f;
			const float wrap = width - u * 2.6f;
			const ImVec2 titleSize = ImGui::CalcTextSize(it->title.c_str(), nullptr, false, wrap);
			const ImVec2 detailSize = it->detail.empty() ? ImVec2(0, 0) : ImGui::CalcTextSize(it->detail.c_str(), nullptr, false, wrap);
			const float height = u * 1.4f + titleSize.y + (it->detail.empty() ? 0.0f : detailSize.y + u * 0.25f);
			// Top notices: in the middle, newest at the top and sliding down into place.
			const ImVec2 min = it->top ? ImVec2((display.x - width) * 0.5f, topEdge - slide) : ImVec2(display.x - u * 1.5f + slide - width, bottom - height);
			const ImVec2 max(min.x + width, min.y + height);

			ImVec4 panel = c.panelRaised;
			panel.w = 0.97f * alpha;
			ui::glass(draw, min, max, panel, u * 0.7f, true);
			ImVec4 mark = it->kind == Kind::success ? c.success : it->kind == Kind::problem ? c.danger : it->kind == Kind::warning ? c.warn : c.accent;
			mark.w = alpha;
			draw->AddRectFilled(ImVec2(min.x + u * 0.55f, min.y + u * 0.6f), ImVec2(min.x + u * 0.75f, max.y - u * 0.6f), ImGui::ColorConvertFloat4ToU32(mark), u * 0.1f);

			ImVec4 text = c.text;
			text.w = alpha;
			ImVec4 muted = c.muted;
			muted.w = alpha;
			const ImVec2 at(min.x + u * 1.4f, min.y + u * 0.7f);
			draw->AddText(nullptr, 0.0f, at, ImGui::ColorConvertFloat4ToU32(text), it->title.c_str(), nullptr, wrap);
			if (!it->detail.empty())
				draw->AddText(nullptr, 0.0f, ImVec2(at.x, at.y + titleSize.y + u * 0.25f), ImGui::ColorConvertFloat4ToU32(muted), it->detail.c_str(), nullptr, wrap);

			if (it->top)
				topEdge = max.y + u * 0.5f;
			else
				bottom = min.y - u * 0.5f;
		}
	}
}
