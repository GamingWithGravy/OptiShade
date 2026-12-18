#include "widgets.h"
#include "i18n.h"

#include <algorithm>
#include <cfloat>
#include <chrono>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unordered_map>

namespace optishade::ui
{
	namespace
	{
		Palette s_palette = palette(0, 1.0f);
		ImFont *s_heading = nullptr;
		const char *s_trail = nullptr;
		constexpr float PI = 3.14159265f;
		// Leaf corners, as on the launcher (22px 7px): the top-left and bottom-right round more than the others.
		constexpr float LEAF_SMALL = 0.32f;

		// Applies the current fade (style alpha) so hand-drawn shapes fade with the page.
		ImU32 u32(const ImVec4 &color) { return ImGui::GetColorU32(color); }

		ImVec4 mix(const ImVec4 &a, const ImVec4 &b, float t)
		{
			return ImVec4(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t, a.w + (b.w - a.w) * t);
		}

		ImVec4 with_alpha(ImVec4 color, float alpha)
		{
			color.w *= alpha;
			return color;
		}

		ImVec4 tone_color(Tone tone)
		{
			switch (tone)
			{
			case Tone::good: return s_palette.success;
			case Tone::warn: return s_palette.warn;
			case Tone::bad: return s_palette.danger;
			case Tone::accent: return s_palette.accent;
			default: return s_palette.muted;
			}
		}

		void text_at(ImDrawList *draw, float size, ImVec2 at, ImU32 color, const char *text, const char *end = nullptr)
		{
			draw->AddText(ImGui::GetFont(), size, at, color, text, end);
		}

		// The outline of a leaf-cornered box, as a path on the draw list.
		void leaf_path(ImDrawList *draw, ImVec2 min, ImVec2 max, float big)
		{
			const float most = std::max(0.0f, std::min(max.x - min.x, max.y - min.y) * 0.5f);
			const float b = std::min(big, most);
			const float s = std::min(big * LEAF_SMALL, most);
			if (b < 0.5f)
			{
				draw->PathRect(min, max);
				return;
			}
			draw->PathArcToFast(ImVec2(min.x + b, min.y + b), b, 6, 9);   // top left
			draw->PathArcToFast(ImVec2(max.x - s, min.y + s), s, 9, 12);  // top right
			draw->PathArcToFast(ImVec2(max.x - b, max.y - b), b, 0, 3);   // bottom right
			draw->PathArcToFast(ImVec2(min.x + s, max.y - s), s, 3, 6);   // bottom left
		}

		// Recolours the vertices just added so the fill blends between two colours.
		template <typename Weight>
		void blend_vertices(ImDrawList *draw, int first, Weight weight, ImVec4 a, ImVec4 b)
		{
			for (int i = first; i < draw->VtxBuffer.Size; ++i)
			{
				ImDrawVert &v = draw->VtxBuffer[i];
				v.col = u32(mix(a, b, std::clamp(weight(v.pos), 0.0f, 1.0f)));
			}
		}
	}

	void set_palette(const Palette &palette) { s_palette = palette; }

#ifdef OPTISHADE_HARNESS
	// Test builds: text wider than the box it is drawn in is written down once (OptiShade-clipped.txt in the test's
	// folder), so a screenshot run in a longer language fails on it rather than relying on someone spotting it.
	void report_clipped(const char *where, const char *text, float need, float room)
	{
		static std::unordered_map<std::string, bool> said;
		const std::string key = std::string(where) + "|" + text;
		if (said[key])
			return;
		said[key] = true;
		FILE *file = nullptr;
		if (fopen_s(&file, "OptiShade-clipped.txt", "a") == 0 && file)
		{
			std::fprintf(file, "%s\t%.0f > %.0f\t%s\n", where, need, room, text);
			std::fclose(file);
		}
	}
#define OPTISHADE_FITS(where, text, need, room) do { if ((need) > (room) + 0.5f) report_clipped(where, text, need, room); } while (0)
#else
#define OPTISHADE_FITS(where, text, need, room) do { } while (0)
#endif

	// Text a little wider than its box (a longer language) is drawn smaller to fit, down to 80%; anything still too wide
	// is cut at the box's edge by the caller. Returns the size to draw at.
	float fitted(float size, float width, float room)
	{
		return width > room && width > 0.0f ? std::max(size * 0.8f, size * room / width) : size;
	}
	void set_heading_font(ImFont *font) { s_heading = font; }
	ImFont *heading_font() { return s_heading; }
	void set_trail(const char *trail) { s_trail = trail; }

	// Heavy text like the launcher's headings: Bahnschrift where the host has it, otherwise the
	// menu's own font drawn twice, a hair apart.
	void strong_text(ImDrawList *draw, float size, ImVec2 at, ImU32 color, const char *text, const char *end)
	{
		if (s_heading)
		{
			draw->AddText(s_heading, size, at, color, text, end);
			return;
		}
		const float offset = std::max(0.6f, size * 0.03f);
		text_at(draw, size, at, color, text, end);
		text_at(draw, size, ImVec2(at.x + offset, at.y), color, text, end);
	}

	float strong_width(float size, const char *text, const char *end)
	{
		if (s_heading)
		{
			ImGui::PushFont(s_heading, size);
			const float width = ImGui::CalcTextSize(text, end).x;
			ImGui::PopFont();
			return width;
		}
		return ImGui::CalcTextSize(text, end).x * (size / ImGui::GetFontSize()) + std::max(0.6f, size * 0.03f);
	}

	// A small label in sentence case, like the launcher's section labels (no capitals, no spacing).
	// Returns the width drawn.
	float eyebrow(ImDrawList *draw, float size, ImVec2 at, ImU32 color, const char *text)
	{
		strong_text(draw, size, at, color, text, nullptr);
		return strong_width(size, text, nullptr);
	}

	void eyebrow_label(const char *text, const ImVec4 &color)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const float width = eyebrow(ImGui::GetWindowDrawList(), u * 0.8f, at, u32(color), text);
		ImGui::Dummy(ImVec2(width, u * 1.0f));
	}

	void leaf(ImDrawList *draw, ImVec2 min, ImVec2 max, ImU32 color, float big)
	{
		leaf_path(draw, min, max, big);
		draw->PathFillConvex(color);
	}

	void leaf_line(ImDrawList *draw, ImVec2 min, ImVec2 max, ImU32 color, float big, float thickness)
	{
		// Half a pixel in, so the line sits on the edge as ImGui's own borders do.
		leaf_path(draw, ImVec2(min.x + 0.5f, min.y + 0.5f), ImVec2(max.x - 0.5f, max.y - 0.5f), big);
		draw->PathStroke(color, ImDrawFlags_Closed, thickness);
	}

	void leaf_gradient(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 left, ImVec4 right, float big)
	{
		const int first = draw->VtxBuffer.Size;
		leaf(draw, min, max, u32(left), big);
		const float width = std::max(1.0f, max.x - min.x);
		blend_vertices(draw, first, [&](ImVec2 p) { return (p.x - min.x) / width; }, left, right);
	}

	void duo(ImDrawList *draw, ImVec2 min, ImVec2 max, float big, float alpha, bool vertical)
	{
		// The launcher's duotone: accent, then its deep shade a little past half way, then the warm end.
		// A filled shape has no points in its middle, so the colours are laid on two halves that meet exactly at a
		// straight cut, drawn without edge smoothing (smoothed edges would leave a line where they meet, and
		// overlapping halves a bright one when the button is faded). One smoothed outline then goes round the whole.
		const ImVec4 a = with_alpha(s_palette.accent, alpha), b = with_alpha(s_palette.accent2, alpha), c = with_alpha(s_palette.warm, alpha);
		constexpr float split = 0.55f;
		const float length = std::max(1.0f, vertical ? max.y - min.y : max.x - min.x);
		const float across = vertical ? max.x - min.x : max.y - min.y;
		const float most = std::max(0.0f, std::min(max.x - min.x, max.y - min.y) * 0.5f);
		const float r = std::min(big, most), sm = std::min(big * LEAF_SMALL, most);
		const float start = vertical ? min.y : min.x;
		const float cut = start + length * split;
		const auto weight = [&](ImVec2 p, int half) {
			const float t = ((vertical ? p.y : p.x) - start) / length;
			return half == 0 ? t / split : (t - split) / (1.0f - split);
		};
		// The cut must be clear of the rounded corners; on a short shape there is one blend instead.
		if (across <= 0.0f || cut - r < start || cut + r > start + length)
		{
			const int first = draw->VtxBuffer.Size;
			leaf(draw, min, max, u32(a), big);
			blend_vertices(draw, first, [&](ImVec2 p) { return ((vertical ? p.y : p.x) - start) / length; }, a, c);
			return;
		}
		const auto shade = [&](ImVec2 p) {
			const float t = std::clamp(((vertical ? p.y : p.x) - start) / length, 0.0f, 1.0f);
			return t < split ? mix(a, b, t / split) : mix(b, c, (t - split) / (1.0f - split));
		};
		const ImDrawListFlags flags = draw->Flags;
		draw->Flags &= ~ImDrawListFlags_AntiAliasedFill;
		for (int half = 0; half < 2; ++half)
		{
			const int first = draw->VtxBuffer.Size;
			if (!vertical && half == 0)
			{
				draw->PathArcToFast(ImVec2(min.x + r, min.y + r), r, 6, 9);
				draw->PathLineTo(ImVec2(cut, min.y));
				draw->PathLineTo(ImVec2(cut, max.y));
				draw->PathArcToFast(ImVec2(min.x + sm, max.y - sm), sm, 3, 6);
			}
			else if (!vertical)
			{
				draw->PathLineTo(ImVec2(cut, min.y));
				draw->PathArcToFast(ImVec2(max.x - sm, min.y + sm), sm, 9, 12);
				draw->PathArcToFast(ImVec2(max.x - r, max.y - r), r, 0, 3);
				draw->PathLineTo(ImVec2(cut, max.y));
			}
			else if (half == 0)
			{
				draw->PathArcToFast(ImVec2(min.x + r, min.y + r), r, 6, 9);
				draw->PathArcToFast(ImVec2(max.x - sm, min.y + sm), sm, 9, 12);
				draw->PathLineTo(ImVec2(max.x, cut));
				draw->PathLineTo(ImVec2(min.x, cut));
			}
			else
			{
				draw->PathLineTo(ImVec2(max.x, cut));
				draw->PathArcToFast(ImVec2(max.x - r, max.y - r), r, 0, 3);
				draw->PathArcToFast(ImVec2(min.x + sm, max.y - sm), sm, 3, 6);
				draw->PathLineTo(ImVec2(min.x, cut));
			}
			draw->PathFillConvex(u32(half == 0 ? a : b));
			blend_vertices(draw, first, [&](ImVec2 p) { return weight(p, half); }, half == 0 ? a : b, half == 0 ? b : c);
		}
		draw->Flags = flags;
		// The smoothed edge: the outline with points at the cut, so its colours follow the fill's.
		const int first = draw->VtxBuffer.Size;
		const float in = 0.5f;
		if (!vertical)
		{
			draw->PathArcToFast(ImVec2(min.x + r, min.y + r), std::max(0.0f, r - in), 6, 9);
			draw->PathLineTo(ImVec2(cut, min.y + in));
			draw->PathArcToFast(ImVec2(max.x - sm, min.y + sm), std::max(0.0f, sm - in), 9, 12);
			draw->PathArcToFast(ImVec2(max.x - r, max.y - r), std::max(0.0f, r - in), 0, 3);
			draw->PathLineTo(ImVec2(cut, max.y - in));
			draw->PathArcToFast(ImVec2(min.x + sm, max.y - sm), std::max(0.0f, sm - in), 3, 6);
		}
		else
		{
			draw->PathArcToFast(ImVec2(min.x + r, min.y + r), std::max(0.0f, r - in), 6, 9);
			draw->PathArcToFast(ImVec2(max.x - sm, min.y + sm), std::max(0.0f, sm - in), 9, 12);
			draw->PathLineTo(ImVec2(max.x - in, cut));
			draw->PathArcToFast(ImVec2(max.x - r, max.y - r), std::max(0.0f, r - in), 0, 3);
			draw->PathArcToFast(ImVec2(min.x + sm, max.y - sm), std::max(0.0f, sm - in), 3, 6);
			draw->PathLineTo(ImVec2(min.x + in, cut));
		}
		draw->PathStroke(u32(a), ImDrawFlags_Closed, 1.0f);
		for (int v = first; v < draw->VtxBuffer.Size; ++v)
		{
			ImDrawVert &vertex = draw->VtxBuffer[v];
			// Keep the stroke's own edge fade: only its colour changes.
			const float fade = static_cast<float>((vertex.col >> IM_COL32_A_SHIFT) & 0xFF) / 255.0f;
			const ImVec4 tint = shade(vertex.pos);
			vertex.col = ImGui::GetColorU32(ImVec4(tint.x, tint.y, tint.z, 1.0f)) & ~IM_COL32_A_MASK;
			vertex.col |= static_cast<ImU32>(std::lround(fade * 255.0f)) << IM_COL32_A_SHIFT;
		}
	}
	const Palette &colors() { return s_palette; }

	// Seconds since the last UI frame, from the system clock: the host's UI clock
	// isn't reliable in every host (Fusion Engine's runs at its own pace).
	float frame_delta()
	{
		static int lastFrame = -1;
		static float delta = 0.0f;
		static auto last = std::chrono::steady_clock::now();
		const int frame = ImGui::GetFrameCount();
		if (frame != lastFrame)
		{
			const auto now = std::chrono::steady_clock::now();
			delta = std::clamp(std::chrono::duration<float>(now - last).count(), 0.0f, 0.1f);
			last = now;
			lastFrame = frame;
		}
		return delta;
	}

	float ease(ImGuiID id, float target, float speed)
	{
		static std::unordered_map<ImGuiID, float> values;
		const auto found = values.find(id);
		float &value = found == values.end() ? (values[id] = target) : found->second;
		const float dt = frame_delta();
		value += (target - value) * (1.0f - std::exp(-speed * dt));
		if (std::fabs(target - value) < 0.002f)
			value = target;
		return value;
	}

	void glass(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 color, float rounding, bool border)
	{
		// Lift the colour toward the top-left corner for a gentle sheen, like the launcher cards.
		const int first = draw->VtxBuffer.Size;
		leaf(draw, min, max, u32(color), rounding);
		const float span = std::max(1.0f, (max.x - min.x) + (max.y - min.y));
		const ImVec4 lifted(std::min(1.0f, color.x + 0.035f), std::min(1.0f, color.y + 0.025f), std::min(1.0f, color.z + 0.05f), color.w);
		blend_vertices(draw, first, [&](ImVec2 p) { return ((p.x - min.x) + (p.y - min.y)) / span; }, lifted, color);
		if (border)
			draw->AddRect(min, max, u32(s_palette.line), rounding);
	}

	void gradient(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 left, ImVec4 right, float rounding)
	{
		const int first = draw->VtxBuffer.Size;
		draw->AddRectFilled(min, max, u32(left), rounding);
		const float width = std::max(1.0f, max.x - min.x);
		blend_vertices(draw, first, [&](ImVec2 p) { return (p.x - min.x) / width; }, left, right);
	}

	void icon(ImDrawList *d, ImVec2 c, float r, Icon kind, ImU32 col)
	{
		const float w = std::max(1.4f, r * 0.16f);
		switch (kind)
		{
		case Icon::home: // house
		{
			const ImVec2 roof[3] = { { c.x - r, c.y - r * 0.05f }, { c.x, c.y - r * 0.9f }, { c.x + r, c.y - r * 0.05f } };
			d->AddPolyline(roof, 3, col, 0, w);
			d->AddRect(ImVec2(c.x - r * 0.7f, c.y - r * 0.25f), ImVec2(c.x + r * 0.7f, c.y + r * 0.85f), col, r * 0.1f, 0, w);
			d->AddRect(ImVec2(c.x - r * 0.2f, c.y + r * 0.25f), ImVec2(c.x + r * 0.2f, c.y + r * 0.85f), col, 0.0f, 0, w);
			break;
		}
		case Icon::performance: // gauge
			d->PathArcTo(c, r, PI * 0.8f, PI * 2.2f, 24);
			d->PathStroke(col, 0, w);
			d->AddLine(c, ImVec2(c.x + r * 0.55f, c.y - r * 0.5f), col, w);
			d->AddCircleFilled(c, r * 0.18f, col);
			break;
		case Icon::neural: // four-point spark
		{
			const ImVec2 p[8] = {
				{ c.x, c.y - r }, { c.x + r * 0.22f, c.y - r * 0.22f }, { c.x + r, c.y }, { c.x + r * 0.22f, c.y + r * 0.22f },
				{ c.x, c.y + r }, { c.x - r * 0.22f, c.y + r * 0.22f }, { c.x - r, c.y }, { c.x - r * 0.22f, c.y - r * 0.22f } };
			d->AddPolyline(p, 8, col, ImDrawFlags_Closed, w);
			break;
		}
		case Icon::effects: // picture with a mountain and sun
			d->AddRect(ImVec2(c.x - r, c.y - r * 0.8f), ImVec2(c.x + r, c.y + r * 0.8f), col, r * 0.2f, 0, w);
			d->AddLine(ImVec2(c.x - r * 0.75f, c.y + r * 0.55f), ImVec2(c.x - r * 0.1f, c.y - r * 0.15f), col, w);
			d->AddLine(ImVec2(c.x - r * 0.1f, c.y - r * 0.15f), ImVec2(c.x + r * 0.75f, c.y + r * 0.55f), col, w);
			d->AddCircleFilled(ImVec2(c.x + r * 0.45f, c.y - r * 0.4f), r * 0.16f, col);
			break;
		case Icon::editor: // three sliders
			for (int i = -1; i <= 1; ++i)
			{
				const float y = c.y + i * r * 0.65f;
				d->AddLine(ImVec2(c.x - r, y), ImVec2(c.x + r, y), col, w);
				d->AddCircleFilled(ImVec2(c.x + (i == 0 ? 0.45f : -0.35f) * r, y), r * 0.2f, col);
			}
			break;
		case Icon::settings: // gear
			d->AddCircle(c, r * 0.6f, col, 18, w);
			d->AddCircle(c, r * 0.22f, col, 12, w);
			for (int i = 0; i < 8; ++i)
			{
				const float a = i * PI / 4.0f;
				d->AddLine(ImVec2(c.x + std::cos(a) * r * 0.6f, c.y + std::sin(a) * r * 0.6f), ImVec2(c.x + std::cos(a) * r, c.y + std::sin(a) * r), col, w);
			}
			break;
		case Icon::search: // magnifier
			d->AddCircle(ImVec2(c.x - r * 0.2f, c.y - r * 0.2f), r * 0.6f, col, 18, w);
			d->AddLine(ImVec2(c.x + r * 0.25f, c.y + r * 0.25f), ImVec2(c.x + r * 0.85f, c.y + r * 0.85f), col, w * 1.3f);
			break;
		case Icon::api:
		case Icon::layers: // stacked layers
			for (int i = 0; i < 3; ++i)
			{
				const float y = c.y - r * 0.55f + i * r * 0.55f;
				const ImVec2 p[4] = { { c.x - r, y }, { c.x, y - r * 0.4f }, { c.x + r, y }, { c.x, y + r * 0.4f } };
				d->AddPolyline(p, 4, col, ImDrawFlags_Closed, w);
			}
			break;
		case Icon::display: // monitor
			d->AddRect(ImVec2(c.x - r, c.y - r * 0.75f), ImVec2(c.x + r, c.y + r * 0.45f), col, r * 0.15f, 0, w);
			d->AddLine(ImVec2(c.x, c.y + r * 0.45f), ImVec2(c.x, c.y + r * 0.85f), col, w);
			d->AddLine(ImVec2(c.x - r * 0.45f, c.y + r * 0.85f), ImVec2(c.x + r * 0.45f, c.y + r * 0.85f), col, w);
			break;
		case Icon::chart: // bar chart
			d->AddLine(ImVec2(c.x - r, c.y + r * 0.85f), ImVec2(c.x + r, c.y + r * 0.85f), col, w);
			d->AddRect(ImVec2(c.x - r * 0.8f, c.y + r * 0.1f), ImVec2(c.x - r * 0.35f, c.y + r * 0.85f), col, r * 0.08f, 0, w);
			d->AddRect(ImVec2(c.x - r * 0.2f, c.y - r * 0.75f), ImVec2(c.x + r * 0.25f, c.y + r * 0.85f), col, r * 0.08f, 0, w);
			d->AddRect(ImVec2(c.x + r * 0.4f, c.y - r * 0.25f), ImVec2(c.x + r * 0.85f, c.y + r * 0.85f), col, r * 0.08f, 0, w);
			break;
		case Icon::cockpit: // attitude indicator: a dial with the horizon and wings
			d->AddCircle(c, r, col, 28, w);
			d->AddLine(ImVec2(c.x - r * 0.95f, c.y + r * 0.1f), ImVec2(c.x + r * 0.95f, c.y - r * 0.1f), col, w);
			d->AddLine(ImVec2(c.x - r * 0.55f, c.y + r * 0.35f), ImVec2(c.x - r * 0.15f, c.y + r * 0.35f), col, w);
			d->AddLine(ImVec2(c.x + r * 0.15f, c.y + r * 0.35f), ImVec2(c.x + r * 0.55f, c.y + r * 0.35f), col, w);
			d->AddCircleFilled(ImVec2(c.x, c.y + r * 0.35f), r * 0.12f, col);
			break;
		case Icon::keys: // keyboard
		{
			d->AddRect(ImVec2(c.x - r, c.y - r * 0.6f), ImVec2(c.x + r, c.y + r * 0.6f), col, r * 0.18f, 0, w);
			for (int row = 0; row < 2; ++row)
				for (int k = 0; k < 4; ++k)
					d->AddRectFilled(ImVec2(c.x - r * 0.72f + k * r * 0.4f, c.y - r * 0.32f + row * r * 0.34f), ImVec2(c.x - r * 0.5f + k * r * 0.4f, c.y - r * 0.14f + row * r * 0.34f), col);
			d->AddLine(ImVec2(c.x - r * 0.45f, c.y + r * 0.35f), ImVec2(c.x + r * 0.45f, c.y + r * 0.35f), col, w);
			break;
		}
		case Icon::check: // tick in a circle
			d->AddCircle(c, r, col, 24, w);
			d->AddLine(ImVec2(c.x - r * 0.45f, c.y), ImVec2(c.x - r * 0.1f, c.y + r * 0.38f), col, w);
			d->AddLine(ImVec2(c.x - r * 0.1f, c.y + r * 0.38f), ImVec2(c.x + r * 0.5f, c.y - r * 0.35f), col, w);
			break;
		default: // info
			d->AddCircle(c, r, col, 24, w);
			d->AddLine(ImVec2(c.x, c.y - r * 0.1f), ImVec2(c.x, c.y + r * 0.55f), col, w);
			d->AddCircleFilled(ImVec2(c.x, c.y - r * 0.5f), w * 0.9f, col);
			break;
		}
	}

	void brand(float size)
	{
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		// Text width scales linearly with font size.
		// Same wordmark as the launcher: "Opti" in white, "Shade" in the accent.
		const float opti = strong_width(size, "Opti", nullptr);
		strong_text(draw, size, at, u32(s_palette.text), "Opti", nullptr);
		strong_text(draw, size, ImVec2(at.x + opti, at.y), u32(s_palette.accent), "Shade", nullptr);
		ImGui::Dummy(ImVec2(strong_width(size, "OptiShade", nullptr) + size * 0.1f, size));
	}

	void page_title(const char *title, const char *description)
	{
		const float u = ImGui::GetFontSize();
		ImDrawList *draw = ImGui::GetWindowDrawList();
		ImVec2 at = ImGui::GetCursorScreenPos();
		// The trail above the title, as on the launcher: a short duotone bar and where the page sits.
		if (s_trail && *s_trail)
		{
			const float bar = u * 1.45f, thick = std::max(2.0f, u * 0.17f);
			const float mid = at.y + u * 0.45f;
			duo(draw, ImVec2(at.x, mid - thick * 0.5f), ImVec2(at.x + bar, mid + thick * 0.5f), thick * 0.5f, 1.0f, false);
			strong_text(draw, u * 0.82f, ImVec2(at.x + bar + u * 0.55f, mid - u * 0.43f), u32(s_palette.accent), s_trail, nullptr);
			ImGui::Dummy(ImVec2(1.0f, u * 1.05f));
			at = ImGui::GetCursorScreenPos();
		}
		OPTISHADE_FITS("page title", title, strong_width(u * 2.1f, title), ImGui::GetContentRegionAvail().x);
		strong_text(draw, u * 2.1f, at, u32(s_palette.text), title, nullptr);
		ImGui::Dummy(ImVec2(1.0f, u * 2.2f));
		ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
		ImGui::TextWrapped("%s", description);
		ImGui::PopStyleColor();
		ImGui::Dummy(ImVec2(1.0f, u * 0.5f));
	}

	void card(const char *id, const char *heading, const char *description, const std::function<void()> &contents)
	{
		const float u = ImGui::GetFontSize();
		// The page area the card sits in; its background must not draw outside it.
		ImDrawList *parentDraw = ImGui::GetWindowDrawList();
		const ImVec2 clipMin = parentDraw->GetClipRectMin();
		const ImVec2 clipMax = parentDraw->GetClipRectMax();
		ImGui::PushStyleColor(ImGuiCol_ChildBg, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleColor(ImGuiCol_Border, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(u * 1.3f, u * 1.0f));
		if (ImGui::BeginChild(id, ImVec2(0, 0), ImGuiChildFlags_Borders | ImGuiChildFlags_AutoResizeY | ImGuiChildFlags_AlwaysUseWindowPadding))
		{
			const ImVec2 p = ImGui::GetWindowPos();
			const ImVec2 s = ImGui::GetWindowSize();
			ImDrawList *draw = ImGui::GetWindowDrawList();
			draw->PushClipRect(clipMin, clipMax, false);
			glass(draw, p, ImVec2(p.x + s.x, p.y + s.y), s_palette.panel, u * 1.2f, true);
			// The launcher's cards light a duotone line along the top when the pointer is over them.
			const float lit = ease(ImGui::GetID("##lit"), ImGui::IsWindowHovered(ImGuiHoveredFlags_ChildWindows | ImGuiHoveredFlags_AllowWhenBlockedByActiveItem) ? 1.0f : 0.0f);
			if (lit > 0.01f)
				duo(draw, ImVec2(p.x + u * 1.2f, p.y - 1.0f), ImVec2(p.x + s.x - u * 1.2f, p.y + 1.0f), 1.0f, 0.9f * lit, false);
			draw->PopClipRect();
			if (heading && *heading)
			{
				// Card title like the launcher's cards: bold, in the text colour.
				const ImVec2 titleAt = ImGui::GetCursorScreenPos();
				OPTISHADE_FITS("card", heading, strong_width(u * 1.12f, heading), ImGui::GetContentRegionAvail().x);
				strong_text(ImGui::GetWindowDrawList(), u * 1.12f, titleAt, u32(s_palette.text), heading, nullptr);
				ImGui::Dummy(ImVec2(1.0f, u * 1.2f));
				if (description && *description)
				{
					ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
					ImGui::TextWrapped("%s", description);
					ImGui::PopStyleColor();
				}
				ImGui::Dummy(ImVec2(1.0f, u * 0.2f));
			}
			contents();
		}
		ImGui::EndChild();
		ImGui::PopStyleVar();
		ImGui::PopStyleColor(2);
		ImGui::Dummy(ImVec2(1.0f, u * 0.35f));
	}

	void setting_row(const char *label, const char *help, const std::function<void()> &control, float controlFraction)
	{
		const float u = ImGui::GetFontSize();
		const float width = ImGui::GetContentRegionAvail().x;
		const float start = ImGui::GetCursorPosX();
		// Side by side when there's room; otherwise the control goes under its label,
		// so neither is squeezed or cut off.
		const float labelWidth = ImGui::CalcTextSize(label).x;
		const bool stacked = width * controlFraction < u * 12.0f || labelWidth > width * (1.0f - controlFraction) - u * 0.8f;
		ImGui::BeginGroup();
		ImGui::AlignTextToFramePadding();
		ImGui::TextUnformatted(label);
		if (!stacked)
			ImGui::SameLine(start + width * (1.0f - controlFraction));
		ImGui::SetNextItemWidth(-1.0f);
		control();
		// The description spans the whole card, under the row.
		if (help && *help)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
			ImGui::PushTextWrapPos(0.0f);
			ImGui::TextUnformatted(help);
			ImGui::PopTextWrapPos();
			ImGui::PopStyleColor();
		}
		ImGui::EndGroup();
		ImGui::Spacing();
	}

	bool switch_pill(const char *id, bool *value)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 size(u * 3.2f, ImGui::GetFrameHeight());
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const bool clicked = ImGui::InvisibleButton(id, size);
		if (clicked)
			*value = !*value;
#ifdef OPTISHADE_HARNESS
		// Test builds: a switch named by OPTISHADE_TEST_CLICK is brought into view and clicked like a slider is.
		if (g_testTarget.label && std::strcmp(g_testTarget.label, id) == 0)
		{
			g_testTarget.found = true;
			g_testTarget.enabled = true;
			g_testTarget.left = ImGui::GetItemRectMin().x;
			g_testTarget.right = ImGui::GetItemRectMax().x;
			g_testTarget.at = ImVec2(g_testTarget.left + 4.0f, (ImGui::GetItemRectMin().y + ImGui::GetItemRectMax().y) * 0.5f);
			if (clicked)
				++g_testTarget.applied;
			if (!ImGui::IsItemVisible() || ImGui::GetItemRectMax().y > ImGui::GetWindowPos().y + ImGui::GetWindowHeight())
				ImGui::SetScrollHereY(0.5f);
		}
#endif
		const float t = ease(ImGui::GetItemID(), *value ? 1.0f : 0.0f, 16.0f);
		const bool hovered = ImGui::IsItemHovered();
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 min(at.x, at.y + u * 0.1f), max(at.x + size.x, at.y + size.y - u * 0.1f);
		const float radius = (max.y - min.y) * 0.5f;
		draw->AddRectFilled(min, max, u32(hovered ? s_palette.buttonHover : s_palette.button), radius);
		if (t > 0.01f)
			gradient(draw, min, max, with_alpha(s_palette.accent, t), with_alpha(s_palette.accent2, t), radius);
		const float knob = radius - u * 0.15f;
		const float x = min.x + knob + u * 0.15f + (size.x - 2.0f * (knob + u * 0.15f)) * t;
		draw->AddCircleFilled(ImVec2(x, (min.y + max.y) * 0.5f), knob, u32(s_palette.text));
		return clicked;
	}

	bool toggle(const char *label, bool *value, const char *help)
	{
		const float width = ImGui::GetContentRegionAvail().x;
		const float start = ImGui::GetCursorPosX();
		const float pill = ImGui::GetFontSize() * 3.2f;
		ImGui::PushID(label);
		ImGui::AlignTextToFramePadding();
		const char *end = std::strstr(label, "##");
		ImGui::TextUnformatted(label, end);
		ImGui::SameLine(start + width - pill);
		const bool clicked = switch_pill("##switch", value);
		if (help && *help)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
			ImGui::PushTextWrapPos(start + width - pill - ImGui::GetFontSize());
			ImGui::TextWrapped("%s", help);
			ImGui::PopTextWrapPos();
			ImGui::PopStyleColor();
		}
		ImGui::PopID();
		return clicked;
	}

	namespace
	{
		// Draws the track and knob over the slider that was just submitted.
		void draw_track(float fraction)
		{
			const float u = ImGui::GetFontSize();
			const ImVec2 min = ImGui::GetItemRectMin();
			const ImVec2 max = ImGui::GetItemRectMax();
			ImDrawList *draw = ImGui::GetWindowDrawList();
			const float y = (min.y + max.y) * 0.5f;
			const float radius = u * 0.55f;
			const float left = min.x + radius;
			const float right = max.x - radius;
			const float shown = ease(ImGui::GetItemID(), std::clamp(fraction, 0.0f, 1.0f), 24.0f);
			const float x = left + (right - left) * shown;
			const float thickness = u * 0.4f;
			draw->AddRectFilled(ImVec2(left, y - thickness * 0.5f), ImVec2(right, y + thickness * 0.5f), u32(s_palette.button), thickness);
			if (x > left + 1.0f)
				gradient(draw, ImVec2(left, y - thickness * 0.5f), ImVec2(x, y + thickness * 0.5f), s_palette.accent2, s_palette.accent, thickness);
			const bool active = ImGui::IsItemActive() || ImGui::IsItemHovered();
			draw->AddCircleFilled(ImVec2(x, y), radius * (active ? 1.12f : 1.0f), u32(s_palette.text));
			draw->AddCircle(ImVec2(x, y), radius * (active ? 1.12f : 1.0f), u32(s_palette.accent), 24, 2.0f);
		}

		struct TrackStyle
		{
			TrackStyle()
			{
				ImGui::PushStyleColor(ImGuiCol_FrameBg, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_FrameBgHovered, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_FrameBgActive, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_SliderGrab, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_SliderGrabActive, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0, 0, 0, 0));
				ImGui::PushStyleColor(ImGuiCol_Border, ImVec4(0, 0, 0, 0));
			}
			~TrackStyle()
			{
				ImGui::PopStyleColor(7);
			}
		};

		// Typing a value: the slider being typed into, and what's typed so far.
		ImGuiID s_typing = 0;
		char s_typed[48] = {};
		bool s_focus = false;

		void start_typing(ImGuiID id, const char *text)
		{
			s_typing = id;
			s_focus = true;
			std::snprintf(s_typed, sizeof(s_typed), "%s", text);
		}

		// The value in a small box beside the track. Click it (or double-click / Ctrl+click
		// the track) to type a value. Returns true with *typed set when one was entered.
		bool value_box(ImGuiID id, const char *text, float width, bool trackWantsTyping, double *typed)
		{
			const float u = ImGui::GetFontSize();
			if (trackWantsTyping)
				start_typing(id, text);
			ImGui::SameLine(0, u * 0.35f);
			if (s_typing == id)
			{
				ImGui::SetNextItemWidth(width);
				if (s_focus)
				{
					ImGui::SetKeyboardFocusHere();
					s_focus = false;
				}
				ImGui::PushID(static_cast<int>(id));
				const bool enter = ImGui::InputText("##typed", s_typed, sizeof(s_typed), ImGuiInputTextFlags_EnterReturnsTrue | ImGuiInputTextFlags_AutoSelectAll | ImGuiInputTextFlags_CharsScientific);
				const bool done = enter || ImGui::IsItemDeactivated();
				const bool cancelled = ImGui::IsKeyPressed(ImGuiKey_Escape);
				ImGui::PopID();
				if (cancelled)
				{
					s_typing = 0;
					return false;
				}
				if (done)
				{
					s_typing = 0;
					char *end = nullptr;
					const double value = std::strtod(s_typed, &end);
					if (end != s_typed)
					{
						*typed = value;
						return true;
					}
				}
				return false;
			}
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const float h = ImGui::GetFrameHeight();
			ImGui::PushID(static_cast<int>(id));
			const bool clicked = ImGui::InvisibleButton("##valuebox", ImVec2(width, h));
			const bool hover = ImGui::IsItemHovered();
			ImGui::PopID();
			ImDrawList *draw = ImGui::GetWindowDrawList();
			leaf(draw, at, ImVec2(at.x + width, at.y + h), u32(hover ? s_palette.buttonHover : s_palette.panelRaised), u * 0.6f);
			leaf_line(draw, at, ImVec2(at.x + width, at.y + h), u32(hover ? s_palette.lineStrong : s_palette.line), u * 0.6f);
			const float w = ImGui::CalcTextSize(text).x;
			draw->AddText(ImVec2(at.x + (width - w) * 0.5f, at.y + (h - u) * 0.5f), u32(s_palette.text), text);
			if (hover)
				ImGui::SetTooltip("%s", tr("Click to type a value"));
			if (clicked)
				start_typing(id, text);
			return false;
		}

		// Double-click or Ctrl+click on the track also starts typing.
		bool track_wants_typing()
		{
			return ImGui::IsItemHovered() && (ImGui::IsMouseDoubleClicked(ImGuiMouseButton_Left) || (ImGui::GetIO().KeyCtrl && ImGui::IsMouseClicked(ImGuiMouseButton_Left)));
		}
	}

	// The mouse wheel over a slider: its notches, the slider taking the wheel so the page doesn't scroll. 0 elsewhere.
	static float wheel_notches()
	{
		if (!ImGui::IsItemHovered())
			return 0.0f;
		ImGui::SetItemKeyOwner(ImGuiKey_MouseWheelY);
		ImGui::SetItemKeyOwner(ImGuiKey_MouseWheelX);
		const ImGuiIO &io = ImGui::GetIO();
		return io.MouseWheel != 0.0f ? io.MouseWheel : io.MouseWheelH;
	}

	// One notch moves 1% of the slider's range; with Shift held, 0.1% for fine tuning.
	static bool wheel_float(float *value, float minimum, float maximum, float notches)
	{
		if (notches == 0.0f || !(maximum > minimum))
			return false;
		const float step = (maximum - minimum) * (ImGui::GetIO().KeyShift ? 0.001f : 0.01f);
		const float next = std::clamp(*value + notches * step, minimum, maximum);
		if (next == *value)
			return false;
		*value = next;
		return true;
	}

	bool track(const char *id, float *value, float minimum, float maximum, const char *format)
	{
		bool changed;
		const float u = ImGui::GetFontSize();
		const float box = u * 3.8f;
		const float width = std::max(u * 3.0f, ImGui::CalcItemWidth() - box - u * 0.35f);
		const ImGuiID typingId = ImGui::GetID(id);
		char text[32];
		std::snprintf(text, sizeof(text), format, *value);
		{
			TrackStyle style;
			ImGui::SetNextItemWidth(width);
			changed = ImGui::SliderFloat(id, value, minimum, maximum, "", ImGuiSliderFlags_NoInput);
		}
		if (wheel_float(value, minimum, maximum, wheel_notches()))
			changed = true;
		draw_track(maximum > minimum ? (*value - minimum) / (maximum - minimum) : 0.0f);
		double typed = 0.0;
		if (value_box(typingId, text, box, track_wants_typing(), &typed))
		{
			// Typed values may go past the slider's range, as in the effect's own settings.
			*value = static_cast<float>(typed);
			changed = true;
		}
		return changed;
	}

	bool track_settled(const char *id, float *value, float minimum, float maximum, const char *format)
	{
		static std::unordered_map<ImGuiID, float> dragged;
		const float u = ImGui::GetFontSize();
		const float box = u * 3.8f;
		const float width = std::max(u * 3.0f, ImGui::CalcItemWidth() - box - u * 0.35f);
		const ImGuiID typingId = ImGui::GetID(id);
		const float before = *value;
		bool changed;
		{
			TrackStyle style;
			ImGui::SetNextItemWidth(width);
			changed = ImGui::SliderFloat(id, value, minimum, maximum, "", ImGuiSliderFlags_NoInput);
		}
		const ImGuiID slider = ImGui::GetItemID();
		// The wheel sets the value at once (nothing is held).
		if (!ImGui::IsItemActive())
			if (float wheeled = before; wheel_float(&wheeled, minimum, maximum, wheel_notches()))
			{
				*value = wheeled;
				draw_track(maximum > minimum ? (wheeled - minimum) / (maximum - minimum) : 0.0f);
				char shownText[32];
				std::snprintf(shownText, sizeof(shownText), format, wheeled);
				double unused = 0.0;
				value_box(typingId, shownText, box, false, &unused);
				return true;
			}
#ifdef OPTISHADE_HARNESS
		const bool testing = g_testTarget.label && std::strcmp(g_testTarget.label, id) == 0;
		if (testing)
		{
			g_testTarget.found = true;
			g_testTarget.enabled = true;
			g_testTarget.left = ImGui::GetItemRectMin().x;
			g_testTarget.right = ImGui::GetItemRectMax().x;
			g_testTarget.at = ImVec2(g_testTarget.left + 4.0f, (ImGui::GetItemRectMin().y + ImGui::GetItemRectMax().y) * 0.5f);
			if (!ImGui::IsItemVisible() || ImGui::GetItemRectMax().y > ImGui::GetWindowPos().y + ImGui::GetWindowHeight())
				ImGui::SetScrollHereY(0.5f); // test builds: the slider is brought into view
		}
#endif
		const bool held = ImGui::IsItemActive();
		const bool letGo = ImGui::IsItemDeactivated();
		// While it is held the slider shows where it is; the value in use stays until it is let go.
		if (held && changed)
			dragged[slider] = *value;
		const auto it = dragged.find(slider);
		const float shown = it != dragged.end() ? it->second : *value;
		draw_track(maximum > minimum ? (shown - minimum) / (maximum - minimum) : 0.0f);
		char text[32];
		std::snprintf(text, sizeof(text), format, shown);
		double typed = 0.0;
		if (value_box(typingId, text, box, track_wants_typing(), &typed))
		{
			*value = static_cast<float>(typed);
			return true;
		}
		if (held)
		{
			*value = before;
			return false;
		}
		if (it != dragged.end() && (letGo || !held))
		{
			*value = it->second;
			dragged.erase(it);
#ifdef OPTISHADE_HARNESS
			if (testing)
				++g_testTarget.applied;
#endif
			return true;
		}
		return changed;
	}

	bool track_int(const char *id, int *value, int minimum, int maximum, const char *format)
	{
		bool changed;
		const float u = ImGui::GetFontSize();
		const float box = u * 3.8f;
		const float width = std::max(u * 3.0f, ImGui::CalcItemWidth() - box - u * 0.35f);
		const ImGuiID typingId = ImGui::GetID(id);
		char text[32];
		std::snprintf(text, sizeof(text), format, *value);
		{
			TrackStyle style;
			ImGui::SetNextItemWidth(width);
			changed = ImGui::SliderInt(id, value, minimum, maximum, "", ImGuiSliderFlags_NoInput);
		}
		// Whole steps on the wheel: one per notch (ten with a wide range), one with Shift held.
		if (const float notches = wheel_notches(); notches != 0.0f && maximum > minimum)
		{
			const int step = ImGui::GetIO().KeyShift ? 1 : std::max(1, (maximum - minimum) / 100);
			const int next = std::clamp(*value + static_cast<int>(std::lround(notches)) * step, minimum, maximum);
			if (next != *value)
			{
				*value = next;
				changed = true;
			}
		}
		draw_track(maximum > minimum ? static_cast<float>(*value - minimum) / static_cast<float>(maximum - minimum) : 0.0f);
		double typed = 0.0;
		if (value_box(typingId, text, box, track_wants_typing(), &typed))
		{
			*value = static_cast<int>(std::lround(typed));
			changed = true;
		}
		return changed;
	}

	void status_row(Icon kind, const char *label, const char *value, Tone tone)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const ImVec4 tint = tone_color(tone);
		icon(ImGui::GetWindowDrawList(), ImVec2(at.x + u * 0.6f, at.y + u * 0.6f), u * 0.5f, kind, u32(tint));
		ImGui::SetCursorPosX(ImGui::GetCursorPosX() + u * 2.0f);
		ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
		ImGui::TextUnformatted(label);
		ImGui::PopStyleColor();
		ImGui::SameLine(ImGui::GetWindowWidth() * 0.45f);
		ImGui::PushStyleColor(ImGuiCol_Text, tone == Tone::neutral ? s_palette.text : tint);
		ImGui::PushTextWrapPos(0.0f);
		ImGui::TextUnformatted(value);
		ImGui::PopTextWrapPos();
		ImGui::PopStyleColor();
		ImGui::Separator();
	}

	void chip(const char *label, Tone tone)
	{
		const float u = ImGui::GetFontSize();
		const ImVec4 tint = tone_color(tone);
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const ImVec2 size(ImGui::CalcTextSize(label).x + u * 1.7f, u * 1.55f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		leaf(draw, at, ImVec2(at.x + size.x, at.y + size.y), u32(with_alpha(tint, 0.14f)), u * 0.6f);
		leaf_line(draw, at, ImVec2(at.x + size.x, at.y + size.y), u32(with_alpha(tint, 0.45f)), u * 0.6f);
		draw->AddCircleFilled(ImVec2(at.x + u * 0.65f, at.y + size.y * 0.5f), u * 0.18f, u32(tint));
		draw->AddText(ImVec2(at.x + u * 1.05f, at.y + (size.y - u) * 0.5f), u32(tone == Tone::neutral ? s_palette.text : tint), label);
		ImGui::Dummy(size);
	}

	void keycap(const char *label)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const ImVec2 size(ImGui::CalcTextSize(label).x + u, u * 1.45f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		leaf(draw, at, ImVec2(at.x + size.x, at.y + size.y), u32(s_palette.panelRaised), u * 0.55f);
		leaf_line(draw, at, ImVec2(at.x + size.x, at.y + size.y), u32(s_palette.lineStrong), u * 0.55f);
		draw->AddText(ImVec2(at.x + u * 0.5f, at.y + u * 0.22f), u32(s_palette.text), label);
		ImGui::Dummy(size);
	}

	void note(const char *text)
	{
		ImGui::PushStyleColor(ImGuiCol_Text, s_palette.muted);
		ImGui::TextWrapped("%s", text);
		ImGui::PopStyleColor();
	}

	bool star_button(const char *id, bool on, float size)
	{
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const bool clicked = ImGui::InvisibleButton(id, ImVec2(size, size));
		const bool hover = ImGui::IsItemHovered();
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 c(at.x + size * 0.5f, at.y + size * 0.5f);
		const float outer = size * 0.34f, inner = outer * 0.48f;
		ImVec2 points[10];
		for (int i = 0; i < 10; ++i)
		{
			const float angle = -1.5707963f + static_cast<float>(i) * 0.6283185f;
			const float r = (i % 2) ? inner : outer;
			points[i] = ImVec2(c.x + std::cos(angle) * r, c.y + std::sin(angle) * r);
		}
		const ImVec4 gold(0.98f, 0.78f, 0.36f, 1.0f);
		if (on)
		{
			// Filled star as triangles from the centre (the outline isn't convex).
			for (int i = 0; i < 10; ++i)
				draw->AddTriangleFilled(c, points[i], points[(i + 1) % 10], u32(gold));
		}
		else
			draw->AddPolyline(points, 10, u32(with_alpha(hover ? s_palette.text : s_palette.muted, hover ? 1.0f : 0.45f)), ImDrawFlags_Closed, std::max(1.0f, size * 0.05f));
		if (hover)
			ImGui::SetTooltip("%s", on ? tr("Remove from favourites") : tr("Add to favourites"));
		return clicked;
	}

	bool arrow_button(const char *id, bool left, float size)
	{
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const bool clicked = ImGui::InvisibleButton(id, ImVec2(size, size));
		const float hover = ease(ImGui::GetItemID(), ImGui::IsItemHovered() ? 1.0f : 0.0f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 max(at.x + size, at.y + size);
		leaf(draw, at, max, u32(mix(s_palette.panelRaised, s_palette.buttonHover, hover)), size * 0.4f);
		leaf_line(draw, at, max, u32(s_palette.lineStrong), size * 0.4f);
		const ImVec2 c(at.x + size * 0.5f, at.y + size * 0.5f);
		const float d = size * 0.16f;
		const ImU32 ink = u32(mix(s_palette.muted, s_palette.text, hover));
		if (left)
			draw->AddTriangleFilled(ImVec2(c.x - d, c.y), ImVec2(c.x + d, c.y - d * 1.5f), ImVec2(c.x + d, c.y + d * 1.5f), ink);
		else
			draw->AddTriangleFilled(ImVec2(c.x + d, c.y), ImVec2(c.x - d, c.y + d * 1.5f), ImVec2(c.x - d, c.y - d * 1.5f), ink);
		return clicked;
	}

#ifdef OPTISHADE_HARNESS
	TestTarget g_testTarget;

	namespace
	{
		// The test names a button by its words; a label may carry a ###id after them.
		bool is_test_target(const char *label)
		{
			if (!g_testTarget.label)
				return false;
			const char *end = std::strstr(label, "##");
			const size_t length = end ? static_cast<size_t>(end - label) : std::strlen(label);
			return std::strlen(g_testTarget.label) == length && std::strncmp(g_testTarget.label, label, length) == 0;
		}
	}
#endif

	bool primary_button(const char *label, ImVec2 size, bool enabled, bool onPress)
	{
		const float u = ImGui::GetFontSize();
		const char *end = std::strstr(label, "##");
		const ImVec2 textSize = ImGui::CalcTextSize(label, end);
		if (size.x <= 0.0f) size.x = textSize.x + u * 2.0f;
		if (size.y <= 0.0f) size.y = ImGui::GetFrameHeight();
		const ImVec2 at = ImGui::GetCursorScreenPos();
#ifdef OPTISHADE_HARNESS
		if (is_test_target(label))
		{
			g_testTarget.found = true;
			g_testTarget.enabled = enabled;
			g_testTarget.at = ImVec2(at.x + size.x * 0.5f, at.y + size.y * 0.5f);
		}
#endif
		ImGui::BeginDisabled(!enabled);
		const bool released = ImGui::InvisibleButton(label, size);
		const bool clicked = enabled && (onPress ? ImGui::IsItemHovered() && ImGui::IsMouseClicked(ImGuiMouseButton_Left) : released);
		ImGui::EndDisabled();
#ifdef OPTISHADE_HARNESS
		if (is_test_target(label))
		{
			g_testTarget.hovered |= ImGui::IsItemHovered();
			g_testTarget.active |= ImGui::IsItemActive();
			g_testTarget.clicked |= clicked;
			g_testTarget.blocked |= ImGui::IsMouseClicked(ImGuiMouseButton_Left) && ImGui::IsItemHovered(ImGuiHoveredFlags_AllowWhenBlockedByActiveItem | ImGuiHoveredFlags_AllowWhenOverlappedByItem) && !ImGui::IsItemHovered();
		}
#endif
		const float hover = ease(ImGui::GetItemID(), enabled && ImGui::IsItemHovered() ? 1.0f : 0.0f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 max(at.x + size.x, at.y + size.y);
		const float rounding = std::min(u * 0.75f, size.y * 0.45f);
		if (enabled)
		{
			// The launcher's primary button: the duotone with dark text, a soft glow under it that grows on hover,
			// and a lift of a hair.
			const float lift = hover * u * 0.1f;
			const ImVec2 top(at.x, at.y - lift), bottom(max.x, max.y - lift);
			leaf(draw, ImVec2(at.x - 1, at.y + 3), ImVec2(max.x + 1, max.y + 5), u32(with_alpha(s_palette.accent2, 0.18f + hover * 0.16f)), rounding + 1);
			duo(draw, top, bottom, rounding, 1.0f, false);
			if (hover > 0.01f)
				leaf(draw, top, bottom, u32(ImVec4(1, 1, 1, 0.08f * hover)), rounding);
			const float width = strong_width(u, label, end);
			const float room = size.x - u * 0.6f;
			const float text = fitted(u, width, room);
			OPTISHADE_FITS("primary button", label, width * text / u, room);
			draw->PushClipRect(top, bottom, true);
			strong_text(draw, text, ImVec2(at.x + (size.x - width * text / u) * 0.5f, at.y - lift + (size.y - text) * 0.5f), u32(s_palette.ink), label, end);
			draw->PopClipRect();
		}
		else
		{
			leaf(draw, at, max, u32(s_palette.panelRaised), rounding);
			leaf_line(draw, at, max, u32(s_palette.line), rounding);
			const float width = strong_width(u, label, end);
			strong_text(draw, u, ImVec2(at.x + (size.x - width) * 0.5f, at.y + (size.y - u) * 0.5f), u32(s_palette.muted), label, end);
		}
		return clicked;
	}

	bool nav_item(const char *label, Icon kind, bool active, float height)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const float width = ImGui::GetContentRegionAvail().x;
		const bool clicked = ImGui::InvisibleButton(label, ImVec2(width, height));
		const ImGuiID id = ImGui::GetItemID();
		const float hover = ease(id, ImGui::IsItemHovered() ? 1.0f : 0.0f);
		const float on = ease(id + 1, active ? 1.0f : 0.0f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const ImVec2 max(at.x + width, at.y + height);
		const float rounding = u * 0.75f;

		// The launcher's rail stops: a faint lift on hover; the page you're on gets an accent wash and the duotone bar.
		if (hover > 0.01f && on < 0.99f)
			leaf(draw, at, max, u32(ImVec4(1, 1, 1, 0.06f * hover * (1.0f - on))), rounding);
		if (on > 0.01f)
		{
			leaf_gradient(draw, at, max, with_alpha(s_palette.accent, 0.20f * on), with_alpha(s_palette.accent2, 0.15f * on), rounding);
			const float bar = (height - u * 1.0f) * on;
			duo(draw, ImVec2(at.x, at.y + (height - bar) * 0.5f), ImVec2(at.x + u * 0.22f, at.y + (height + bar) * 0.5f), u * 0.11f, 1.0f, true);
		}
		const float nudge = hover * u * 0.15f;
		const ImVec4 ink = mix(s_palette.muted, s_palette.text, std::max(hover, on));
		const ImU32 iconInk = u32(mix(ink, s_palette.accent, on));
		if (width < u * 6.0f)
		{
			// Narrow menu: icon only, name on hover.
			icon(draw, ImVec2(at.x + width * 0.5f + nudge * 0.5f, at.y + height * 0.5f), u * 0.6f, kind, iconInk);
			if (ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", label);
		}
		else
		{
			icon(draw, ImVec2(at.x + u * 1.25f + nudge, at.y + height * 0.5f), u * 0.55f, kind, iconInk);
			// A name longer than the list is wide (some languages) is drawn a little smaller to fit; if it still doesn't,
			// it is cut at the edge and shown whole when pointed at.
			const float room = width - u * 2.8f;
			const float natural = std::max(strong_width(u, label, nullptr), ImGui::CalcTextSize(label).x);
			const float size = natural > room ? std::max(u * 0.8f, u * room / natural) : u;
			const float drawn = natural * size / u;
			OPTISHADE_FITS("page list", label, drawn, room);
			draw->PushClipRect(at, ImVec2(at.x + width - u * 0.2f, at.y + height), true);
			const ImVec2 where(at.x + u * 2.5f + nudge, at.y + (height - size) * 0.5f);
			if (on > 0.5f)
				strong_text(draw, size, where, u32(ink), label, nullptr);
			else
				draw->AddText(ImGui::GetFont(), size, where, u32(ink), label);
			draw->PopClipRect();
			if (drawn > room + 0.5f && ImGui::IsItemHovered())
				ImGui::SetTooltip("%s", label);
		}
		return clicked;
	}

	bool action_tile(const char *id, Icon kind, const char *title, const char *description, ImVec2 size)
	{
		const float u = ImGui::GetFontSize();
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const bool clicked = ImGui::InvisibleButton(id, size);
		const float hover = ease(ImGui::GetItemID(), ImGui::IsItemHovered() ? 1.0f : 0.0f);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const float lift = hover * u * 0.15f;
		const ImVec2 min(at.x, at.y - lift), max(at.x + size.x, at.y + size.y - lift);
		const float rounding = u * 1.2f;
		glass(draw, min, max, mix(s_palette.panel, s_palette.panelRaised, hover * 0.6f), rounding, false);
		leaf_line(draw, min, max, u32(mix(s_palette.line, s_palette.lineStrong, hover)), rounding);
		if (hover > 0.01f)
			duo(draw, ImVec2(min.x + rounding, min.y - 1.0f), ImVec2(max.x - rounding, min.y + 1.0f), 1.0f, 0.9f * hover, false);

		// Icon in a soft accent leaf.
		const ImVec2 badge(min.x + u * 1.1f, min.y + u * 1.0f);
		leaf(draw, badge, ImVec2(badge.x + u * 2.3f, badge.y + u * 2.3f), u32(s_palette.accentSoft), u * 0.8f);
		icon(draw, ImVec2(badge.x + u * 1.15f, badge.y + u * 1.15f), u * 0.65f, kind, u32(s_palette.accent));

		const float titleRoom = max.x - min.x - u * 2.2f;
		const float titleNatural = strong_width(u * 1.12f, title);
		const float titleSize = fitted(u * 1.12f, titleNatural, titleRoom);
		OPTISHADE_FITS("tile", title, titleNatural * titleSize / (u * 1.12f), titleRoom);
		draw->PushClipRect(min, ImVec2(max.x - u * 0.8f, max.y), true);
		strong_text(draw, titleSize, ImVec2(min.x + u * 1.1f, badge.y + u * 2.9f + (u * 1.12f - titleSize) * 0.5f), u32(s_palette.text), title, nullptr);
		draw->PopClipRect();
		const ImVec4 clip(min.x + u * 1.1f, min.y, max.x - u * 0.8f, max.y);
		OPTISHADE_FITS("tile text height", description, badge.y + u * 4.3f + ImGui::CalcTextSize(description, nullptr, false, max.x - min.x - u * 2.2f).y, max.y - u * 0.4f);
		draw->AddText(ImGui::GetFont(), u, ImVec2(min.x + u * 1.1f, badge.y + u * 4.3f), u32(s_palette.muted), description, nullptr, max.x - min.x - u * 2.2f, &clip);
		// Small arrow that slides in on hover.
		const float ax = max.x - u * 1.4f + hover * u * 0.3f;
		const float ay = min.y + u * 1.6f;
		draw->AddLine(ImVec2(ax - u * 0.35f, ay - u * 0.35f), ImVec2(ax, ay), u32(with_alpha(s_palette.accent, 0.4f + hover * 0.6f)), 2.0f);
		draw->AddLine(ImVec2(ax, ay), ImVec2(ax - u * 0.35f, ay + u * 0.35f), u32(with_alpha(s_palette.accent, 0.4f + hover * 0.6f)), 2.0f);
		return clicked;
	}

	bool button(const char *label, const ImVec2 &requested)
	{
		// ImGui's own button (keyboard and controller focus, disabled state, the caller's colours and text
		// alignment) over a leaf-cornered face like the launcher's secondary buttons, its label in the heading font.
		const float u = ImGui::GetFontSize();
		const ImGuiStyle &style = ImGui::GetStyle();
		const char *end = std::strstr(label, "##");
		const float width = strong_width(u, label, end);
		const ImVec2 room = ImGui::GetContentRegionAvail();
		ImVec2 size(requested.x > 0.0f ? requested.x : requested.x < 0.0f ? std::max(4.0f, room.x + requested.x) : width + style.FramePadding.x * 2.0f,
			requested.y > 0.0f ? requested.y : requested.y < 0.0f ? std::max(4.0f, room.y + requested.y) : ImGui::GetFrameHeight());
		const ImVec2 at = ImGui::GetCursorScreenPos();
		const ImVec2 max(at.x + size.x, at.y + size.y);
		ImDrawList *draw = ImGui::GetWindowDrawList();
		const float rounding = std::min(u * 0.7f, size.y * 0.45f);
		const ImVec4 face = ImGui::GetStyleColorVec4(ImGuiCol_Button);
		const ImVec4 faceHover = ImGui::GetStyleColorVec4(ImGuiCol_ButtonHovered);
		const ImVec4 ink = ImGui::GetStyleColorVec4(ImGuiCol_Text);
		// The face is drawn first, under ImGui's own (clear) button, with where the pointer is now.
		const bool over = ImGui::IsWindowHovered(ImGuiHoveredFlags_ChildWindows) && ImGui::IsMouseHoveringRect(at, max);
		const bool held = over && ImGui::IsMouseDown(ImGuiMouseButton_Left);
		const float hover = ease(ImGui::GetID(label), over ? 1.0f : 0.0f);
		leaf(draw, at, max, u32(held ? mix(faceHover, s_palette.accent2, 0.25f) : mix(face, faceHover, hover)), rounding);
		leaf_line(draw, at, max, u32(mix(s_palette.lineStrong, s_palette.accent, hover * 0.6f)), rounding);
		ImGui::PushStyleColor(ImGuiCol_Button, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleColor(ImGuiCol_ButtonHovered, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleColor(ImGuiCol_ButtonActive, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleColor(ImGuiCol_Text, ImVec4(0, 0, 0, 0));
		ImGui::PushStyleVar(ImGuiStyleVar_FrameBorderSize, 0.0f);
		const bool clicked = ImGui::Button(label, size);
		ImGui::PopStyleVar();
		ImGui::PopStyleColor(4);
		// Disabled buttons fade with the style's alpha, as ImGui's own do. Long labels are cut at the edge.
		const float inner = std::max(0.0f, size.x - style.FramePadding.x * 2.0f);
		const float labelRoom = size.x - u * 0.4f;
		const float labelSize = fitted(u, width, labelRoom);
		const float drawnWidth = width * labelSize / u;
		OPTISHADE_FITS("button", label, drawnWidth, labelRoom);
		const float x = drawnWidth > inner ? at.x + (size.x - drawnWidth) * 0.5f : at.x + style.FramePadding.x + std::max(0.0f, inner - drawnWidth) * style.ButtonTextAlign.x;
		draw->PushClipRect(at, max, true);
		strong_text(draw, labelSize, ImVec2(x, at.y + (size.y - labelSize) * 0.5f), u32(ink), label, end);
		draw->PopClipRect();
		return clicked;
	}
}
