// Performance: OptiMFG multi frame generation, applied live.
#include "menu.h"
#include "perf_test.h"
#include "monitor.h"
#include "toast.h"
#include "companions.h"
#include "widgets.h"
#include "i18n.h"
#include "../../headset-view/frames_choice.h"
#include "../../headset-view/owner_match.h"

#include <algorithm>
#include <cstdarg>
#include <cstdio>
#include <string>
#include <vector>

namespace optishade
{
	namespace
	{
		// printf into a string (translated patterns can be longer than the English).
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

		// A translated label with an ID that stays the same in every language.
		std::string with_id(const char *text, const char *id) { return std::string(text) + "###" + id; }
		std::string with_id(const char *text, int id) { return std::string(text) + "###" + std::to_string(id); }

		// Three-way choice drawn as joined buttons; the selected one is filled.
		bool segmented(MfgMode &mode, bool dynamicAllowed)
		{
			const struct { const char *label; MfgMode value; } options[] = {
				{ TR_MARK("Follow game"), MfgMode::follow }, { TR_MARK("Fixed"), MfgMode::fixed }, { TR_MARK("Dynamic"), MfgMode::dynamic } };
			const float width = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x * 2.0f) / 3.0f;
			bool changed = false;
			for (int i = 0; i < 3; ++i)
			{
				if (i) ImGui::SameLine();
				const bool selected = mode == options[i].value;
				const bool disabled = options[i].value == MfgMode::dynamic && !dynamicAllowed;
				ImGui::PushID(i);
				const std::string label = with_id(tr(options[i].label), "mode");
				if (selected)
				{
					ui::primary_button(label.c_str(), ImVec2(width, ImGui::GetFrameHeight()));
				}
				else
				{
					ImGui::BeginDisabled(disabled);
					if (ui::button(label.c_str(), ImVec2(width, ImGui::GetFrameHeight())))
					{
						mode = options[i].value;
						changed = true;
					}
					ImGui::EndDisabled();
				}
				ImGui::PopID();
			}
			return changed;
		}

		// The output multiplier as big tiles, 2x up to what this game and GPU allow (as in
		// the release). Picking one switches to a fixed multiplier straight away.
		bool multiplier_tiles(MfgMode &mode, unsigned int &multiplier, unsigned int maximum)
		{
			const float u = ImGui::GetFontSize();
			// Always 2x to 6x, as in the release; ones above this game and GPU's limit are greyed out.
			const int count = 5;
			const int perRow = 5;
			const float gap = ImGui::GetStyle().ItemSpacing.x;
			const float tile = (ImGui::GetContentRegionAvail().x - gap * static_cast<float>(perRow - 1)) / static_cast<float>(perRow);
			bool changed = false;
			for (int i = 0; i < count; ++i)
			{
				const unsigned int n = static_cast<unsigned int>(i + 2);
				if (i % perRow)
					ImGui::SameLine();
				char label[8];
				std::snprintf(label, sizeof(label), "%ux", n);
				const bool selected = mode == MfgMode::fixed && multiplier == n;
				ImGui::PushID(i);
				// A large bold number on each tile; the chosen one is filled with the accent.
				const ImVec2 at = ImGui::GetCursorScreenPos();
				const ImVec2 size(tile, u * 2.0f);
				const bool allowed = n <= maximum;
				ImGui::BeginDisabled(!allowed);
				const bool pressed = ImGui::InvisibleButton("##tile", size) && allowed;
				ImGui::EndDisabled();
				const bool hover = allowed && ImGui::IsItemHovered();
				if (!allowed && ImGui::IsItemHovered(ImGuiHoveredFlags_AllowWhenDisabled))
					ImGui::SetTooltip("%s", tr("Not available yet. It unlocks once the game's own frame generation is on and the game says it can run it."));
				ImDrawList *draw = ImGui::GetWindowDrawList();
				const Palette &c = ui::colors();
				const ImVec2 max(at.x + size.x, at.y + size.y);
				if (!allowed)
					ui::leaf_line(draw, at, max, ImGui::GetColorU32(ImVec4(c.line.x, c.line.y, c.line.z, 0.5f)), u * 0.7f);
				else if (selected)
					ui::duo(draw, at, max, u * 0.7f);
				else
				{
					ui::leaf(draw, at, max, ImGui::GetColorU32(hover ? c.buttonHover : c.panelRaised), u * 0.7f);
					ui::leaf_line(draw, at, max, ImGui::GetColorU32(hover ? c.lineStrong : c.line), u * 0.7f);
				}
				const float textSize = u * 1.15f;
				const float textWidth = ui::strong_width(textSize, label);
				const ImVec4 ink = selected ? c.ink : allowed ? c.text : ImVec4(c.muted.x, c.muted.y, c.muted.z, 0.45f);
				ui::strong_text(draw, textSize, ImVec2(at.x + (size.x - textWidth) * 0.5f, at.y + (size.y - textSize) * 0.5f), ImGui::GetColorU32(ink), label);
				ImGui::PopID();
				if (pressed && !selected)
				{
					mode = MfgMode::fixed;
					multiplier = n;
					changed = true;
				}
			}
			return changed;
		}

		// A big number with its name above it (Game FPS / Displayed FPS).
		void reading(const char *id, const char *title, double value, float width)
		{
			const float u = ImGui::GetFontSize();
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const ImVec2 size(width, u * 4.4f);
			ImDrawList *draw = ImGui::GetWindowDrawList();
			ui::leaf(draw, at, ImVec2(at.x + size.x, at.y + size.y), ImGui::GetColorU32(ui::colors().panelRaised), u * 1.0f);
			ui::leaf_line(draw, at, ImVec2(at.x + size.x, at.y + size.y), ImGui::GetColorU32(ui::colors().line), u * 1.0f);
			ui::eyebrow(draw, u * 0.8f, ImVec2(at.x + u * 0.9f, at.y + u * 0.65f), ImGui::GetColorU32(ui::colors().faint), title);
			char text[32];
			if (value > 0.0)
				std::snprintf(text, sizeof(text), "%.0f", value);
			else
				std::snprintf(text, sizeof(text), "--");
			ui::strong_text(draw, u * 2.0f, ImVec2(at.x + u * 0.9f, at.y + u * 1.6f), ImGui::GetColorU32(ui::colors().text), text);
			const float numberWidth = ui::strong_width(u * 2.0f, text);
			draw->AddText(ImVec2(at.x + u * 1.2f + numberWidth, at.y + u * 2.5f), ImGui::GetColorU32(ui::colors().muted), "FPS");
			ImGui::Dummy(size);
			(void)id;
		}
	}

	// Frame generation Fusion Engine switches itself: XeSS's, or NVIDIA's in its own newer Streamline (games whose own
	// Streamline is an older one that makes 2x at most, such as Microsoft Flight Simulator 2020).
	bool xess_route(const FusionLink *link)
	{
		if (!link)
			return false;
		const std::string route = link->get("fg.route");
		return route == "xefg" || route == "dlssg";
	}

	bool own_streamline_route(const FusionLink *link) { return link && link->get("fg.route") == "dlssg"; }

	// Its files couldn't be loaded as the game started (games with NVIDIA's older version, RTX 40 and 50).
	static bool newer_failed(const FusionLink *link) { return link && link->get_bool("sl.old") && link->get_bool("fg.failed"); }

	const char *mfg_summary(const MfgStatus &s, const FusionLink *link, int &tone)
	{
		static char text[64];
		tone = static_cast<int>(ui::Tone::warn);
		if (!s.installed) { tone = static_cast<int>(ui::Tone::neutral); return tr("OptiMFG not installed"); }
		if (s.compat)
		{
			tone = static_cast<int>(ui::Tone::good);
			const unsigned int multiplier = compat_multiplier(s, link);
			if (!multiplier)
				return tr("OptiMFG follows the game (RTX 20/30)");
			std::snprintf(text, sizeof(text), tr("OptiMFG %ux (RTX 20/30)"), multiplier);
			return text;
		}
		if (xess_route(link))
		{
			if (!link->get_bool("fg.enabled")) { tone = static_cast<int>(ui::Tone::neutral); return tr("OptiMFG off"); }
			if (own_streamline_route(link) && !link->get_bool("fg.game")) return tr("Frame generation off in game");
			if (!link->get_bool("fg.active")) return tr("OptiMFG on, not running yet");
			tone = static_cast<int>(ui::Tone::good);
			std::snprintf(text, sizeof(text), "OptiMFG %dx", link->get_int("fg.running", 2));
			return text;
		}
		if (newer_failed(link)) return tr("OptiMFG didn't start");
		if (!s.reporting) return tr("OptiMFG waiting to start");
		if (!s.fresh) return tr("OptiMFG not responding");
		if (!s.gameFrameGenerationOn) return tr("Frame generation off in game");
		if (!s.frameGenerationOn) return tr("OptiMFG not active yet");
		tone = static_cast<int>(ui::Tone::good);
		if (s.requestedMode == MfgMode::follow) return tr("Following the game");
		if (s.appliedMode == "dynamic") return tr("OptiMFG dynamic");
		if (s.appliedMultiplier >= 2)
		{
			std::snprintf(text, sizeof(text), "OptiMFG %ux", s.appliedMultiplier);
			return text;
		}
		return tr("OptiMFG following the game");
	}

	// More frames than the screen shows only make heat. Says so once it has lasted, with the multiplier that fills the screen.
	static unsigned int too_many_frames(double shown, unsigned int multiplier)
	{
		static double since = 0.0, smooth = 0.0;
		static unsigned int last = 0;
		const double now = ImGui::GetTime();
		smooth = last == multiplier && smooth > 0.0 ? smooth * 0.98 + shown * 0.02 : shown;
		last = multiplier;
		const int screen = monitor::screen_rate();
		const unsigned int enough = monitor::enough_frames(smooth, multiplier, screen);
		if (enough == 0)
		{
			since = now;
			return 0;
		}
		if (now - since < 3.0)
			return 0;
		ui::note(format(tr("Your screen shows %d frames a second, but %ux makes about %.0f, so some are never seen. %ux fills your screen with less heat."), screen, multiplier, smooth, enough).c_str());
		const std::string label = format(tr("Use %ux"), enough) + "###use-enough";
		return ui::button(label.c_str()) ? enough : 0;
	}

	bool mfg_frames(Menu &menu, const FusionLink *link, MfgFrames &out)
	{
		out = {};
		const mfgguard::Rates now = link ? link->rates(monitor::readings().fps) : mfgguard::Rates {};
		if (xess_route(link))
		{
			if (!link->get_bool("fg.enabled") || !link->get_bool("fg.active"))
				return false;
			out.engine = true;
			out.multiplier = link->get_int("fg.running", 0);
			out.gameFps = now.game;
			out.shownFps = now.shown;
			return out.multiplier >= 2 && now.game > 0.0;
		}
		const MfgStatus &s = menu.mfg.status();
		if (!s.installed || s.compat || !s.fresh || !s.frameGenerationOn || s.appliedMode == "dynamic")
			return false;
		out.followsGame = s.requestedMode == MfgMode::follow;
		out.multiplier = static_cast<int>(s.appliedMultiplier);
		// The live count, when it shows this multiplier really running.
		if (link && now.game > 0.0 && link->shown_per_game_frame() == out.multiplier)
		{
			out.gameFps = now.game;
			out.shownFps = now.shown;
		}
		// Else what OptiMFG measured (up to a minute old, 0 on some routes, and at times the same number for both).
		else if (s.gameFps > 0.0 && s.displayedFps > s.gameFps * 1.5)
		{
			out.gameFps = s.gameFps;
			out.shownFps = s.displayedFps;
		}
		return out.multiplier >= 2 && out.gameFps > 0.0;
	}

	// Under the multipliers, on the Home and Performance pages. Off: OptiShade never changes the multiplier by itself.
	static void adjust_switch(Menu &menu)
	{
		ui::setting_row(tr("Adjust OptiMFG automatically"), tr("Lowers the multiplier if it makes more frames than your screen can show, or if your game has too few real frames for it and feels slow. It changes once at most each time you play, and never goes up. Off: the multiplier stays on what you pick."), [&] {
			// At the right edge, as the other switches on the Home page.
			ImGui::SetCursorPosX(ImGui::GetCursorPosX() + ImGui::GetContentRegionAvail().x - ImGui::GetFontSize() * 3.2f);
			ui::switch_pill("##mfgadjust", &menu.settings.mfgAdjust);
		});
	}

	// XeSS frame generation: Fusion Engine owns the switch and the multiplier; OptiMFG raises the limit.
	static bool xess_control(Menu &menu, const FusionLink &link)
	{
		bool on = link.get_bool("fg.enabled");
		bool changed = false;
		if (ui::toggle(with_id(tr("Frame generation"), "fg-enabled").c_str(), &on))
		{
			link.set("fg.enabled", on);
			changed = true;
		}
		// OptiShade's XeSS frame generation on top of the game's own (FSR frame generation on AMD, say): more frames
		// reach the screen than OptiShade makes. Two at once stutter and lose frames.
		if (on && link.get("fg.route") == "xefg" && link.get_bool("fg.active") && link.get_int("fg.shown", 0) > link.get_int("fg.running", 2))
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
			ImGui::TextWrapped("%s", tr("The game's own frame generation is on as well. Two at once stutter and lose frames: turn frame generation off in the game's graphics settings, or turn it off here."));
			ImGui::PopStyleColor();
		}
		ImGui::Separator();
		ImGui::TextUnformatted(tr("Output multiplier"));
		const int most = link.get_int("fg.max", 0);
		const std::string help = most >= 2 ? format(tr("Pick one to use it straight away. Up to %dx in this game."), most) : std::string(tr("Available once frame generation has started."));
		ImGui::TextColored(ui::colors().muted, "%s", help.c_str());
		MfgMode mode = on ? MfgMode::fixed : MfgMode::follow;
		unsigned int multiplier = static_cast<unsigned int>(link.get_int("fg.multiplier", 2));
		if (multiplier_tiles(mode, multiplier, static_cast<unsigned int>(most >= 2 ? most : 1)))
		{
			link.set("fg.multiplier", static_cast<int>(multiplier));
			// Already on: the multiplier alone restarts it once.
			if (!on)
				link.set("fg.enabled", true);
			changed = true;
		}
		adjust_switch(menu);
		if (MfgFrames now; on && !changed && !menu.settings.mfgAdjust && mfg_frames(menu, &link, now))
			if (const unsigned int enough = too_many_frames(now.shownFps, static_cast<unsigned int>(now.multiplier)))
			{
				link.set("fg.multiplier", static_cast<int>(enough));
				changed = true;
			}
		return changed;
	}

	// RTX 20 and 30: whether the multiplier can be picked for the game as it runs. Not with an older Fusion Engine, nor in a
	// game whose frame generation is on without its settings passing through it: the engine's file, at the next start, is all
	// there is then.
	static bool compat_live(const FusionLink *link)
	{
		return link && !link->get("mfg.count").empty() && (link->get_int("mfg.max", 0) >= 2 || link->get_int("fg.shown", 0) < 2);
	}

	// RTX 20 and 30: the multiplier in use; 0: the game's own setting decides.
	unsigned int compat_multiplier(const MfgStatus &s, const FusionLink *link)
	{
		// Seen at the screen: what runs, whoever picked it.
		if (const int shown = link && !link->get("mfg.count").empty() ? link->get_int("fg.shown", 0) : 0; shown >= 2)
			return static_cast<unsigned int>(shown);
		if (!compat_live(link))
			return s.compatFrames + 1;
		const int most = link->get_int("mfg.max", 0), picked = link->get_int("mfg.count", 0);
		return picked < 2 || link->get_bool("mfg.refused") ? 0 : static_cast<unsigned int>(most >= 2 ? (std::min)(picked, most) : picked);
	}

	// RTX 20 and 30: the engine's settings file, read as the game starts, holds the most it offers the game; Fusion Engine
	// asks for the multiplier picked here in place of the game's own number.
	bool compat_control(Menu &menu, const FusionLink *link)
	{
		const std::filesystem::path compatIni = menu.settings.folder / L"Plugins" / L"dlssg_sm86.ini";
		const unsigned int frames = GetPrivateProfileIntW(L"FrameGeneration", L"MaxGeneratedFrames", 3, compatIni.c_str());
		const auto write = [&](unsigned int most) { return WritePrivateProfileStringW(L"FrameGeneration", L"MaxGeneratedFrames", std::to_wstring(most).c_str(), compatIni.c_str()) != 0; };
		if (!compat_live(link))
		{
			// For a report: frame generation runs, but its settings never came through Fusion Engine.
			static bool said = false;
			if (link && !link->get("mfg.count").empty() && !said)
			{
				said = true;
				menu_log(format("RTX 20/30 multiplier: %d frames shown for each the game makes, but the game's frame generation settings don't pass through Fusion Engine, so it only changes at the next game start", link->get_int("fg.shown", 0)).c_str());
			}
			MfgMode mode = MfgMode::fixed;
			unsigned int multiplier = frames + 1;
			bool changed = false;
			if (multiplier_tiles(mode, multiplier, 6))
			{
				if (write(multiplier - 1))
				{
					toast::show(toast::Kind::info, format(tr("Frame generation %ux"), multiplier), tr("Applies the next time you start the game."));
					changed = true;
				}
				else
					toast::show(toast::Kind::problem, tr("Couldn't save the frame generation setting"));
			}
			ui::status_row(ui::Icon::layers, tr("Chosen"), format(tr("%ux (from the next game start)"), frames + 1).c_str());
			return changed;
		}

		const int most = link->get_int("mfg.max", 0);
		const int picked = link->get_int("mfg.count", 0);
		// The file offered more than the engine takes in this game: that is the game's own limit. Not once the file was
		// raised while it runs, which only counts at the next start.
		static bool raised = false;
		const unsigned int maximum = most >= 2 && !raised && static_cast<int>(frames) + 1 > most ? static_cast<unsigned int>(most) : 6;
		MfgMode mode = picked >= 2 ? MfgMode::fixed : MfgMode::follow;
		unsigned int multiplier = picked >= 2 ? static_cast<unsigned int>(picked) : 0;
		bool changed = false;
		ui::setting_row(tr("Control"), tr("Follow game keeps the game's own setting. Dynamic isn't available on this game and GPU."),
			[&] { changed |= segmented(mode, false); }, 0.62f);
		if (changed && mode == MfgMode::fixed && multiplier < 2)
			multiplier = static_cast<unsigned int>(std::clamp(link->get_int("fg.shown", 2), 2, most >= 2 ? most : 6));
		ImGui::Separator();
		ImGui::TextUnformatted(tr("Output multiplier"));
		if (most >= 2)
			ImGui::TextColored(ui::colors().muted, "%s", format(tr("Pick one to use it straight away. Up to %dx in this game."), most).c_str());
		else
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().muted);
			ImGui::TextWrapped("%s", tr("Frame generation is off in the game. Turn on DLSS Frame Generation in the game's graphics settings first, then OptiMFG will use the multiplier you pick here."));
			ImGui::PopStyleColor();
		}
		changed |= multiplier_tiles(mode, multiplier, maximum);
		if (changed)
		{
			link->set("mfg.count", mode == MfgMode::fixed ? static_cast<int>(multiplier) : 0);
			menu_log(format("RTX 20/30 multiplier picked: %ux (0: as the game), most now %dx (0: the game hasn't said), most in the engine's file %ux, shown now %d", mode == MfgMode::fixed ? multiplier : 0u, most, frames + 1, link->get_int("fg.shown", 0)).c_str());
			// More than the file offers: raised for the next start, to 4x at least so that one restart is enough. Never lowered.
			if (mode == MfgMode::fixed && multiplier > frames + 1)
			{
				if (write((std::max)(multiplier - 1, 3u)))
				{
					raised = true;
					toast::show(toast::Kind::info, format(tr("Frame generation %ux"), multiplier), tr("Applies the next time you start the game."));
				}
				else
					toast::show(toast::Kind::problem, tr("Couldn't save the frame generation setting"));
			}
			return true;
		}
		const char *warning = nullptr;
		std::string text;
		if (picked >= 2 && link->get_bool("mfg.refused"))
			warning = tr("The game didn't take this multiplier, so its own setting is in use.");
		else if (most >= 2 && picked > most && maximum == 6)
			warning = (text = format(tr("The multiplier you picked applies the next time you start the game. Until then it's %dx."), most)).c_str();
		if (warning)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
			ImGui::TextWrapped("%s", warning);
			ImGui::PopStyleColor();
		}
		return false;
	}

	bool mfg_mode_control(Menu &menu, const FusionLink *link)
	{
		const MfgStatus &s = menu.mfg.status();
		// RTX 20 and 30: its own control (the Home page's quick controls showed RTX 40/50's, stuck at the game's 2x).
		if (menu.mfg.status().compat)
			return compat_control(menu, link);
		if (!s.installed)
			return false;
		if (xess_route(link))
			return xess_control(menu, *link);
		// OptiShade's newer frame generation should have taken over from the game's older one and couldn't: there is
		// nothing to pick, and it isn't the game's own limit.
		if (newer_failed(link))
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
			ImGui::TextWrapped("%s", tr("NVIDIA's newer frame generation couldn't be loaded when the game started, so OptiMFG isn't running. Press Update for this game in the OptiShade launcher and restart the PC. If this stays, send logs from the Troubleshooter."));
			ImGui::PopStyleColor();
			return false;
		}
		MfgMode mode = s.requestedMode;
		unsigned int multiplier = s.requestedMultiplier < 2 ? 2 : s.requestedMultiplier;
		// The game's Streamline is an older one that keeps its own frame generation (Microsoft Flight Simulator 2020): it
		// makes 2x at most, and OptiMFG never sees its calls, so it can't say whether frame generation is on. Frames
		// counted at the screen can.
		const bool oldStreamline = link != nullptr && link->get_bool("sl.old");
		const int shownNow = link != nullptr ? link->get_int("fg.shown", 0) : 0;
		const unsigned int maximum = oldStreamline ? 2 : s.safeMaximum >= 2 ? s.safeMaximum : 4;
		const bool dynamicAllowed = s.dynamicKnown && s.dynamicSupported;
		bool changed = false;

		ui::setting_row(tr("Control"), dynamicAllowed ? tr("Follow game keeps the game's own setting.") : tr("Follow game keeps the game's own setting. Dynamic isn't available on this game and GPU."),
			[&] { changed |= segmented(mode, dynamicAllowed); }, 0.62f);
		ImGui::Separator();
		ImGui::TextUnformatted(tr("Output multiplier"));
		ImGui::TextColored(ui::colors().muted, "%s", format(tr("Pick one to use it straight away. Up to %ux on this game and GPU."), maximum).c_str());
		// OptiMFG raises the game's own frame generation: with that off nothing is generated, whatever is picked here
		// (nearly every "stuck at 2x" report).
		// NVIDIA's frame generation only runs in DirectX 12: a game switched to DirectX 11 (Microsoft Flight Simulator 2020
		// offers both) keeps its switch on and never makes a frame.
		const bool dx11 = link != nullptr && link->get("upscaler.api") == "DirectX 11";
		if (oldStreamline && dx11 && shownNow < 2)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
			ImGui::TextWrapped("%s", tr("NVIDIA's frame generation, and OptiMFG with it, only runs in DirectX 12. The game's own Frame Generation switch stays on in DirectX 11 but makes no frames."));
			ImGui::TextWrapped("%s", tr("Switch the game to DirectX 12 in its graphics settings, then restart it."));
			ImGui::PopStyleColor();
		}
		else if (oldStreamline)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().muted);
			ImGui::TextWrapped("%s", shownNow >= 2
				? tr("The game's frame generation is on at 2x. This game has NVIDIA's older version, which can't go higher than 2x.")
				: tr("This game has NVIDIA's older frame generation, which tops out at 2x. Turn on DLSS Frame Generation in the game's graphics settings to use it."));
			ImGui::PopStyleColor();
		}
		else if (s.fresh && !s.gameFrameGenerationOn && shownNow < 2)
		{
			ImGui::PushStyleColor(ImGuiCol_Text, ui::colors().warn);
			ImGui::TextWrapped("%s", dx11 ? tr("The game is running in DirectX 11, but DLSS Frame Generation needs DirectX 12. Switch the game to DirectX 12 in its graphics settings and restart it. OptiMFG will then use the multiplier you pick here.")
			                              : tr("Frame generation is off in the game. Turn on DLSS Frame Generation in the game's graphics settings first, then OptiMFG will use the multiplier you pick here."));
			ImGui::PopStyleColor();
			// Microsoft Flight Simulator turns its own frame generation off in its menus, world map and loading screens.
			if (!dx11)
				ui::note(tr("Some games, Microsoft Flight Simulator among them, turn frame generation off in their menus, world map and loading screens. It comes back once you're flying or playing."));
		}
		changed |= multiplier_tiles(mode, multiplier, maximum);
		// The game's older frame generation has 2x and nothing below it: nothing to adjust.
		if (!oldStreamline)
			adjust_switch(menu);
		if (MfgFrames now; !changed && !menu.settings.mfgAdjust && mode == MfgMode::fixed && mfg_frames(menu, link, now))
			if (const unsigned int enough = too_many_frames(now.shownFps, static_cast<unsigned int>(now.multiplier)))
			{
				multiplier = enough;
				changed = true;
			}
		if (changed && !menu.mfg.request(mode, multiplier, s.dynamicTarget))
			ui::status_row(ui::Icon::info, tr("Saving"), menu.mfg.last_error().c_str(), ui::Tone::bad);
		return changed;
	}

	// The VR part in this game, as it says (OptiShadeViewState), read every half second.
	struct VrNow
	{
		bool there = false;   // the VR part is installed in this game
		bool running = false; // a VR session is on
		std::string state[4]; // running, the look, the frames, another layer making the headset's frames
		bool other = false, otherNeural = false;
	};

	static const VrNow &vr_now(Menu &menu)
	{
		static VrNow vr;
		static int there = -1;
		static ULONGLONG readAt = 0, registryAt = 0;
		static bool otherOn = false;
		if (there < 0)
		{
			std::error_code ec;
			there = std::filesystem::exists(menu.settings.folder / L"Plugins" / L"OptiShadeView.asi", ec) ? 1 : 0;
		}
		vr.there = there == 1;
		const ULONGLONG now = GetTickCount64();
		if (!vr.there || now - readAt < 500)
			return vr;
		readAt = now;
		for (std::string &line : vr.state)
			line.clear();
		char text[1024] = {};
		const HMODULE view = GetModuleHandleW(L"OptiShadeView.asi");
		if (const auto ask = view ? reinterpret_cast<int(__cdecl *)(char *, int)>(GetProcAddress(view, "OptiShadeViewState")) : nullptr)
		{
			ask(text, sizeof(text));
			size_t line = 0;
			for (const char *c = text; *c && line < 4; ++c)
				if (*c == 10)
					++line;
				else
					vr.state[line] += *c;
		}
		vr.running = vr.state[0].starts_with("Running");
		// OFXR Bridge (or another layer that makes the headset's frames): in this game now, or switched on for
		// VR games on this PC (its layer only loads once VR starts). Read only, every few seconds.
		if (now - registryAt > 5000)
		{
			registryAt = now;
			otherOn = OptiShadeView::other_frame_maker_switched_on();
		}
		vr.other = otherOn || !vr.state[3].empty();
		// OFXR's own neural rendering loads this file when it runs.
		vr.otherNeural = GetModuleHandleW(L"nvngx.dll_dlssnr.dll") != nullptr;
		return vr;
	}

	// Off, 2x and 4x as big tiles; the one in use is filled. The one pressed (0, 2 or 4), or -1.
	static int headset_tiles(int current)
	{
		const float u = ImGui::GetFontSize();
		const float gap = ImGui::GetStyle().ItemSpacing.x;
		const float tile = (ImGui::GetContentRegionAvail().x - gap * 2.0f) / 3.0f;
		const struct { const char *label; int value; } tiles[] = { { TR_MARK("Off"), 0 }, { "2x", 2 }, { "4x", 4 } };
		int pressed = -1;
		for (int i = 0; i < 3; ++i)
		{
			if (i)
				ImGui::SameLine();
			ImGui::PushID(i);
			const ImVec2 at = ImGui::GetCursorScreenPos();
			const ImVec2 size(tile, u * 2.0f);
			const bool selected = current == tiles[i].value;
			if (ImGui::InvisibleButton("##headsettile", size) && !selected)
				pressed = tiles[i].value;
			const bool hover = ImGui::IsItemHovered();
			ImDrawList *draw = ImGui::GetWindowDrawList();
			const Palette &c = ui::colors();
			const ImVec2 max(at.x + size.x, at.y + size.y);
			if (selected)
				ui::duo(draw, at, max, u * 0.7f);
			else
			{
				ui::leaf(draw, at, max, ImGui::GetColorU32(hover ? c.buttonHover : c.panelRaised), u * 0.7f);
				ui::leaf_line(draw, at, max, ImGui::GetColorU32(hover ? c.lineStrong : c.line), u * 0.7f);
			}
			// "2x" and "4x" have no translation and stay as they are.
			const char *label = tr(tiles[i].label);
			const float textSize = u * 1.15f;
			const float textWidth = ui::strong_width(textSize, label);
			ui::strong_text(draw, textSize, ImVec2(at.x + (size.x - textWidth) * 0.5f, at.y + (size.y - textSize) * 0.5f), ImGui::GetColorU32(selected ? c.ink : c.text), label);
			ImGui::PopID();
		}
		return pressed;
	}

	// While VR runs, frame generation in the headset: OptiShade makes the headset's frames as OptiMFG makes the screen's
	// (the game's own frame generation doesn't run in VR). With none picked for the headset, as OptiMFG has it for the
	// screen (frames_choice.h); `flat`: that multiplier, 0 where there's none. True when drawn (VR running).
	static bool headset_frames(Menu &menu, int flat)
	{
		const VrNow &vr = vr_now(menu);
		if (!vr.there || !vr.running)
			return false;
		ui::status_row(ui::Icon::display, "VR", tr("Running, making frames for the headset"), ui::Tone::good);
		if (vr.other)
		{
			ui::status_row(ui::Icon::layers, "OFXR Bridge", tr("It makes the headset's frames"), ui::Tone::accent);
			ui::note(tr("OptiShade's headset frames stay off while OFXR makes them. Your look and neural rendering still work."));
			return true;
		}
		const std::filesystem::path ini = menu.settings.folder / L"View.ini";
		wchar_t on[16] = {}, times[16] = {};
		GetPrivateProfileStringW(L"Headset", L"Frames", L"", on, 16, ini.c_str());
		GetPrivateProfileStringW(L"Headset", L"Multiplier", L"", times, 16, ini.c_str());
		const OptiShadeView::FramesChoice choice = OptiShadeView::frames_choice(on, times, flat);
		ImGui::Separator();
		ImGui::TextUnformatted(tr("Headset multiplier"));
		ImGui::TextColored(ui::colors().muted, "%s", choice.followsOptiMfg ? tr("Set from your OptiMFG multiplier. Pick one to change it.") : tr("Pick one to use it straight away."));
		if (const int picked = headset_tiles(choice.on ? choice.times : 0); picked >= 0)
		{
			const bool saved = WritePrivateProfileStringW(L"Headset", L"Frames", picked ? L"1" : L"0", ini.c_str()) &&
				(!picked || WritePrivateProfileStringW(L"Headset", L"Multiplier", picked == 4 ? L"4" : L"2", ini.c_str()));
			if (!saved)
				toast::show(toast::Kind::problem, tr("Couldn't save the VR setting"));
		}
		// The VR part's own words (it has no translations yet).
		const std::string &state = vr.state[2];
		if (!state.empty())
			ui::status_row(ui::Icon::check, tr("Running"), state.c_str(), state.starts_with("Making") ? ui::Tone::good : state.starts_with("Not") || state.starts_with("Resting") ? ui::Tone::warn : ui::Tone::neutral);
		ui::note(choice.on && choice.times == 4
			? tr("The game makes a quarter of the frames your headset shows, and OptiShade fills in the other three. The game needs to reach about a quarter of the headset's refresh rate. This uses more GPU power and memory than 2x, and drops to 2x if memory runs short. Turn off the headset's own smoothing (SSW, motion smoothing or reprojection).")
			: tr("The game makes half the frames your headset shows, and OptiShade fills in the rest. The game needs to reach about half the headset's refresh rate. Turn off the headset's own smoothing (SSW, motion smoothing or reprojection)."));
		return true;
	}

	// Only where the VR part is installed: the look and the panels in the headset (frames are on the OptiMFG card).
	static void headset_card(Menu &menu)
	{
		const VrNow &vr = vr_now(menu);
		if (!vr.there)
			return;
		ui::card("##headset", tr("VR headset"), tr("Experimental"), [&] {
			const std::filesystem::path ini = menu.settings.folder / L"View.ini";
			static ULONGLONG readAt = 0;
			static bool look = true, panelsOn = true;
			if (const ULONGLONG now = GetTickCount64(); now - readAt > 500)
			{
				readAt = now;
				look = GetPrivateProfileIntW(L"Headset", L"Looks", 1, ini.c_str()) == 1;
				panelsOn = GetPrivateProfileIntW(L"Headset", L"Panels", 1, ini.c_str()) == 1;
			}
			ui::status_row(ui::Icon::display, "VR", vr.state[0].empty() ? tr("Not loaded in this game") : vr.state[0].c_str(), vr.running ? ui::Tone::good : ui::Tone::neutral);
			const auto write = [&](const wchar_t *name, bool on) {
				readAt = 0;
				if (!WritePrivateProfileStringW(L"Headset", name, on ? L"1" : L"0", ini.c_str()))
					toast::show(toast::Kind::problem, tr("Couldn't save the VR setting"));
			};
			if (ui::toggle(with_id(tr("Look and neural rendering in the headset"), "vr-looks").c_str(), &look))
			{
				write(L"Looks", look);
				toast::show(toast::Kind::info, look ? tr("Look shown in the headset") : tr("Look hidden in the headset"), tr("Takes effect next time VR starts."));
			}
			// This menu and the FPS readout on panels in front of you (DirectX 12 games, and X-Plane 12 through DirectX 11).
			if (ui::toggle(with_id(tr("This menu and the FPS readout in the headset"), "vr-panels").c_str(), &panelsOn))
			{
				write(L"Panels", panelsOn);
				toast::show(toast::Kind::info, panelsOn ? tr("Menu and readout shown in the headset") : tr("Menu and readout hidden in the headset"), tr("Takes effect next time VR starts."));
			}
			if (!vr.state[1].empty())
				ui::status_row(ui::Icon::layers, tr("Now"), vr.state[1].c_str(), vr.state[1].starts_with("Shown") ? ui::Tone::good : ui::Tone::neutral);
			if (vr.other)
				ui::status_row(ui::Icon::layers, "OFXR Bridge", vr.state[3].empty() ? tr("Switched on for VR games: it makes the headset's frames") : tr("In this game: it makes the headset's frames"), ui::Tone::accent);
			if (vr.other && vr.otherNeural)
			{
				ui::status_row(ui::Icon::neural, tr("Neural rendering"), tr("OFXR's is on too: turn one off"), ui::Tone::warn);
				ui::note(tr("Running both costs twice as much and they work against each other. Turn off Neural Rendering in OFXR's settings, or turn off OptiShade's on the Neural rendering page."));
			}
			if (!vr.running)
				ui::note(tr("Headset frame generation follows OptiMFG. Once VR starts, you'll find the headset's multiplier on the OptiMFG card above."));
		});
	}

	const char *headset_summary(Menu &menu, int &tone)
	{
		const VrNow &vr = vr_now(menu);
		if (!vr.there || !vr.running)
			return nullptr;
		tone = static_cast<int>(ui::Tone::neutral);
		if (vr.other)
			return tr("VR: OFXR makes the frames");
		const std::string &state = vr.state[2];
		if (state.starts_with("Making"))
		{
			tone = static_cast<int>(ui::Tone::good);
			return tr("VR frames on");
		}
		if (state.starts_with("Not") || state.starts_with("Resting"))
		{
			tone = static_cast<int>(ui::Tone::warn);
			return tr("VR frames: see Performance");
		}
		return state.starts_with("Starting") ? tr("VR frames starting") : tr("VR frames off");
	}

	// The upscaler in use, and on AMD and Intel cards their own options.
	static void draw_upscaling(Menu &menu, Host &host)
	{
		ui::card("##fusion", "Fusion Engine", menu.otherCard.empty() ? tr("Upscaling and DLSS") : format(tr("Upscaling for your %s card"), menu.otherCard.c_str()).c_str(), [&] {
			const FusionLink *link = host.fusion();
			if (!link)
			{
				ui::status_row(ui::Icon::api, tr("Upscaling"), fusion_state(menu.settings), ui::Tone::neutral);
				if (fusion_engine_loaded(menu.settings) && smooth_motion_on())
					ui::note(tr("Turn off Smooth Motion, RTX HDR and RTX Dynamic Vibrance for this game in the NVIDIA App (any of them stops OptiShade's frame generation and neural rendering here), then start the game again."));
				return;
			}
			const std::string name = link->get("upscaler.name");
			const std::string render = link->get("upscaler.render");
			const std::string output = link->get("upscaler.output");
			const std::string version = link->get("upscaler.version");
			ui::status_row(ui::Icon::api, tr("Upscaler"), name.empty() ? tr("Waiting for the game") : name.c_str(), name.empty() ? ui::Tone::neutral : ui::Tone::good);
			if (!render.empty() && !output.empty())
				ui::status_row(ui::Icon::display, tr("Resolution"), format(tr("%s  to  %s"), render.c_str(), output.c_str()).c_str());
			if (!version.empty())
				ui::status_row(ui::Icon::info, tr("Version"), version.c_str());
			// FSR: the versions AMD's files offer, FSR 4 among them on the cards and drivers that have it.
			std::vector<std::string> fsrVersions;
			{
				const std::string list = link->get("upscaler.fsrVersions");
				size_t from = 0;
				for (size_t at; (at = list.find('\n', from)) != std::string::npos; from = at + 1)
					if (at > from)
						fsrVersions.push_back("FSR " + list.substr(from, at - from));
			}
			if (fsrVersions.size() > 1)
			{
				int picked = link->get_int("upscaler.fsrIndex", 0);
				if (picked < 0 || picked >= static_cast<int>(fsrVersions.size()))
					picked = 0;
				ui::setting_row(tr("FSR version"), tr("FSR 4 is listed on AMD Radeon RX 9000 cards with a recent driver. The change is made straight away."), [&] {
					ImGui::SetNextItemWidth(ImGui::GetContentRegionAvail().x);
					if (ImGui::BeginCombo("##fsrVersion", fsrVersions[static_cast<size_t>(picked)].c_str()))
					{
						for (int n = 0; n < static_cast<int>(fsrVersions.size()); ++n)
							if (ImGui::Selectable((fsrVersions[static_cast<size_t>(n)] + "##" + std::to_string(n)).c_str(), n == picked) && n != picked)
								link->set("upscaler.fsrIndex", n);
						ImGui::EndCombo();
					}
				}, 0.5f);
			}
			ui::note(tr("Fusion Engine uses the upscaler you pick in the game's graphics settings (DLSS, FSR or XeSS)."));
			// AMD and Intel cards: the game is shown an NVIDIA card unless the player turns that off (from the next start).
			// Installed without a note of the card: Fusion Engine's own word for it.
			const std::string maker = !Settings::card.empty() ? menu.otherCard : link->get("card.maker");
			if (maker == "AMD" || maker == "Intel")
			{
				ImGui::Separator();
				bool spoof = link->get_bool("card.spoof");
				if (ui::toggle((tr("Show the game an NVIDIA graphics card") + std::string("###card-spoof")).c_str(), &spoof))
					link->set("card.spoof", spoof);
				ui::note(format(tr("On: the game sees an NVIDIA card, so it offers DLSS and OptiShade can run its upscaling and frame generation. Off: the game sees your %s card and offers its own options, such as FSR 4 in games that have it, but some OptiShade features may not work. Save settings and start the game again to change it."), maker.c_str()).c_str());
			}
		});
	}

	void draw_performance(Menu &menu, Host &host)
	{
		// RTX 20 and 30: the community frame generation package instead of OptiMFG. Its frame
		// count is in its settings file and is read when the game starts.
		const std::filesystem::path compatIni = menu.settings.folder / L"Plugins" / L"dlssg_sm86.ini";
		std::error_code compatError;
		if (std::filesystem::exists(compatIni, compatError))
		{
			ui::page_title(tr("Performance"), tr("OptiMFG: DLSS Frame Generation on your RTX 20 or 30 series card, through a community package (experimental)."));
			ui::card("##dlssgcompat", "OptiMFG", tr("DLSS frame generation for RTX 20 and 30"), [&] {
				const unsigned int frames = GetPrivateProfileIntW(L"FrameGeneration", L"MaxGeneratedFrames", 3, compatIni.c_str());
				if (headset_frames(menu, static_cast<int>(frames) + 1))
					return;
				compat_control(menu, host.fusion());
				if (!compat_live(host.fusion()))
					ui::note(tr("Turn on DLSS Frame Generation in the game's graphics settings. It uses the multiplier you pick here from the next time the game starts."));
				ui::note(tr("If the game doesn't list DLSS Frame Generation, send logs from the launcher's Help page: they include what stopped it."));
			});
			ui::card("##fusion", "Fusion Engine", tr("Upscaling and DLSS"), [&] {
				const FusionLink *link = host.fusion();
				const std::string name = link ? link->get("upscaler.name") : std::string();
				ui::status_row(ui::Icon::api, tr("Upscaler"), name.empty() ? tr("Waiting for the game") : name.c_str(), name.empty() ? ui::Tone::neutral : ui::Tone::good);
				ui::note(tr("Fusion Engine uses the upscaler you pick in the game's graphics settings (DLSS, FSR or XeSS)."));
			});
			headset_card(menu);
			draw_best_settings(menu, host);
		draw_perf_tests(menu, host);
			return;
		}

		ui::page_title(tr("Performance"), tr("Smoother motion with OptiMFG multi frame generation. Changes apply straight away."));
		const MfgStatus &s = menu.mfg.status();
		if (!menu.otherCard.empty())
			draw_upscaling(menu, host);

		ui::card("##optimfg", "OptiMFG", tr("Multi frame generation"), [&] {
			if (headset_frames(menu, s.installed ? (s.requestedMode == MfgMode::fixed ? static_cast<int>(std::max(2u, s.requestedMultiplier)) : 2) : 0))
				return;
			if (!s.installed)
			{
				ui::note(tr("OptiMFG isn't installed in this game, so the game's own frame generation works as normal. To control it from here, add OptiMFG in the launcher: Library, pick the game, then Components."));
				return;
			}
			const FusionLink *link = host.fusion();
			mfg_mode_control(menu, link);
			ImGui::Separator();
			if (xess_route(link))
			{
				int tone = 0;
				const char *running = mfg_summary(s, link, tone);
				if (own_streamline_route(link))
				{
					ui::status_row(ui::Icon::layers, tr("Type"), tr("NVIDIA's newer version, from OptiShade (experimental)"));
					ui::status_row(ui::Icon::check, tr("Running"), running, static_cast<ui::Tone>(tone));
					if (!link->get_bool("fg.game"))
						ui::status_row(ui::Icon::info, tr("Needs"), tr("DLSS Frame Generation on in the game's graphics settings (DirectX 12)"), ui::Tone::warn);
					ui::note(tr("This game comes with NVIDIA's older frame generation, which tops out at 2x. OptiShade uses NVIDIA's newer version instead, without changing the game's files. The game's DLSS Frame Generation setting still turns it on and off."));
					return;
				}
				const bool picture = link->get("fg.inputs") == "picture";
				ui::status_row(ui::Icon::layers, tr("Type"), picture ? tr("XeSS, from the finished picture (experimental)") : tr("XeSS, from this game's upscaler"));
				ui::status_row(ui::Icon::check, tr("Running"), running, static_cast<ui::Tone>(tone));
				// Fusion Engine's own words (it has no translations yet).
				const std::string problem = link->get("fg.problem");
				if (!problem.empty())
					ui::status_row(ui::Icon::info, tr("Needs"), problem.c_str(), ui::Tone::warn);
				if (picture)
					ui::note(tr("This game doesn't share motion or depth, so frames are made from the finished picture alone. Instruments, propellers and the HUD may smear or shimmer. Turn off NVIDIA Smooth Motion for this game."));
				else
					ui::note(menu.otherCard.empty() ? tr("This game has no DLSS Frame Generation, so frames are made from the upscaler's picture and motion. The HUD is part of that picture and may shimmer when it moves.")
						: tr("Frames are made from the upscaler's picture and motion. The HUD is part of that picture and may shimmer when it moves."));
				if (menu.otherCard == "AMD")
					ui::note(tr("If this game uses OptiMFG, turn off AMD Fluid Motion Frames for it in AMD Software: two at once stutter."));
				return;
			}
			const std::string requested = s.requestedMode == MfgMode::fixed ? format(tr("Fixed %ux"), s.requestedMultiplier)
				: std::string(s.requestedMode == MfgMode::dynamic ? tr("Dynamic") : tr("Follow game"));
			ui::status_row(ui::Icon::layers, tr("Requested"), requested.c_str());
			int tone = 0;
			const char *running = mfg_summary(s, link, tone);
			ui::status_row(ui::Icon::check, tr("Running"), running, static_cast<ui::Tone>(tone));
			// Game and displayed frame rates, as the runtime reports them.
			const float gap = ImGui::GetStyle().ItemSpacing.x;
			const float half = (ImGui::GetContentRegionAvail().x - gap) * 0.5f;
			const bool live = s.reporting && s.fresh;
			double gameFps = live ? s.gameFps : 0.0;
			double shownFps = live ? s.displayedFps : 0.0;
			// OptiMFG doesn't measure frame rates on every route (with the game's own DLSS frame generation it reports 0):
			// or the game's only): then OptiShade's own count.
			if ((gameFps <= 0.0 || shownFps <= 0.0) && link)
				if (const mfgguard::Rates now = link->rates(monitor::readings().fps); now.game > 0.0)
				{
					gameFps = now.game;
					shownFps = now.shown;
				}
			reading("##gamefps", tr("Game frame rate"), gameFps, half);
			ImGui::SameLine();
			reading("##shownfps", tr("Displayed frame rate"), shownFps, half);
			if (gameFps <= 0.0 && shownFps <= 0.0)
				ui::note(tr("Frame rates show up once you're in game and OptiMFG is running."));
		});

		headset_card(menu);

		// X-Plane 12 only, and only where it was chosen. The readings are Fusion Engine's own words.
		// Best settings for this PC: the benchmark, started here by the player once they're in a flight.
		draw_best_settings(menu, host);
		draw_perf_tests(menu, host);

		// Frames limited to the screen: the cheapest saving there is, and the picture doesn't change.
		if (const FusionLink *link = host.fusion(); link && !link->get("fl.limit").empty())
			ui::card("##screencap", tr("Frame rate limit"), tr("Less power and heat, with the same picture"), [&] {
				// Off, matched to the screen (automatic), or a fixed number.
				static const int LOCKS[] = { 30, 40, 45, 50, 60, 72, 90, 100, 120, 144, 165 };
				ui::setting_row(tr("Frame rate lock"), tr("Your screen can only show so many frames a second. Above that, the graphics card makes frames nobody sees. Match my screen holds frames just under your screen's refresh rate. A fixed number holds the game's own frame rate there (frame generation adds its frames on top), for steadier frames and less power."), [&] {
					std::string shown = menu.settings.screenCap ? std::string(tr("Match my screen")) : menu.settings.fpsLock > 0 ? format(tr("%d FPS"), menu.settings.fpsLock) : std::string(tr("Off"));
					if (ImGui::BeginCombo("##fpslock", shown.c_str()))
					{
						if (ImGui::Selectable(with_id(tr("Off"), "fpslock-off").c_str(), !menu.settings.screenCap && menu.settings.fpsLock == 0))
						{
							menu.settings.screenCap = false;
							menu.settings.fpsLock = 0;
						}
						if (ImGui::Selectable(with_id(tr("Match my screen"), "fpslock-screen").c_str(), menu.settings.screenCap))
						{
							menu.settings.screenCap = true;
							menu.settings.fpsLock = 0;
						}
						for (const int fps : LOCKS)
							if (ImGui::Selectable(with_id(format(tr("%d FPS"), fps).c_str(), fps).c_str(), !menu.settings.screenCap && menu.settings.fpsLock == fps))
							{
								menu.settings.screenCap = false;
								menu.settings.fpsLock = fps;
							}
						ImGui::EndCombo();
					}
				}, 0.4f);
				if (const int rate = monitor::screen_rate(); rate > 0)
				{
					const float limit = link->get_float("fl.limit");
					const float own = link->get_float("fl.own");
					const int perFrame = link->shown_per_game_frame();
					std::string now = limit <= 0.0f ? format(tr("No limit, screen at %d Hz"), rate)
						: perFrame > 1 ? format(tr("%d frames shown a second (%d from the game), screen at %d Hz"), static_cast<int>(limit + 0.5f), static_cast<int>(limit / perFrame + 0.5f), rate)
									   : format(tr("%d frames a second, screen at %d Hz"), static_cast<int>(limit + 0.5f), rate);
					ui::status_row(ui::Icon::display, tr("Now"), now.c_str(), limit > 0.0f ? ui::Tone::good : ui::Tone::neutral);
					const float wanted = menu.settings.screenCap ? rate * 0.97f : static_cast<float>(menu.settings.fpsLock);
					if (wanted > 0.0f && own > 0.0f && own < wanted)
						ui::note(tr("Your own lower limit in Fusion Engine's settings stays in use."));
				}
				// MSFS AutoFPS caps the sim's frame rate too: two limits fight, and AutoFPS then lowers detail for nothing.
				if ((menu.settings.screenCap || menu.settings.fpsLock > 0) && companions::running(companions::Tool::autoFps))
					ui::note(tr("AutoFPS is running and limits the frame rate as well. Use one limit: turn this one off, or AutoFPS's Cap FPS. AutoFPS reads the frame rate best with RTSS running."));
				ui::note(tr("Save settings to keep it for the next start."));
			});

		// V-Sync, where Fusion Engine presents the frames (empty in Vulkan games shown by Vulkan itself).
		if (const FusionLink *link = host.fusion(); link && !link->get("vs.mode").empty())
			ui::card("##vsync", tr("V-Sync"), tr("Stops the picture tearing"), [&] {
				const int mode = link->get_int("vs.mode");
				ui::setting_row(tr("V-Sync"), tr("On shows each frame only when your screen is ready for it, so the picture doesn't tear. It can add a little delay. With G-SYNC or FreeSync, also pick Match my screen above. Off shows frames straight away, and they can tear."), [&] {
					static const char *MODES[] = { TR_MARK("Follow game"), TR_MARK("On"), TR_MARK("Off") };
					const float width = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x * 2.0f) / 3.0f;
					for (int i = 0; i < 3; ++i)
					{
						if (i) ImGui::SameLine();
						const std::string label = with_id(tr(MODES[i]), format("vsync-%d", i).c_str());
						const ImVec2 size(width, ImGui::GetFrameHeight());
						if (mode == i)
							ui::primary_button(label.c_str(), size);
						else if (ImGui::Button(label.c_str(), size))
							link->set("vs.mode", i);
					}
				}, 0.62f);
				if (mode == 1)
				{
					static const char *EVERY[] = { TR_MARK("1: every refresh"), TR_MARK("2: every second refresh"), TR_MARK("3: every third refresh") };
					const int interval = std::clamp(link->get_int("vs.interval", 1), 1, 3);
					ui::setting_row(tr("Sync interval"), tr("1 is normal V-Sync. 2 and 3 hold the frame rate at a half or a third of your screen's refresh rate."), [&] {
						if (ImGui::BeginCombo("##vsyncinterval", tr(EVERY[interval - 1])))
						{
							for (int i = 1; i <= 3; ++i)
								if (ImGui::Selectable(with_id(tr(EVERY[i - 1]), format("vsync-every-%d", i).c_str()).c_str(), interval == i))
									link->set("vs.interval", i);
							ImGui::EndCombo();
						}
					}, 0.4f);
					if (interval > 1 && (xess_route(link) || menu.mfg.status().installed))
						ui::note(tr("Use 1 while frame generation is on. Higher values are for playing without it."));
				}
				ui::note(tr("Save settings to keep it for the next start."));
			});

		if (const FusionLink *link = host.fusion(); link && link->get_bool("xp.enabled"))
			ui::card("##xplane", "X-Plane", tr("Depth and motion (experimental)"), [&] {
				ui::status_row(ui::Icon::info, tr("Camera"), link->get("xp.camera").c_str());
				ui::status_row(ui::Icon::layers, tr("Depth"), link->get("xp.depth").c_str());
				ui::status_row(ui::Icon::check, tr("Check"), link->get("xp.fit").c_str());
				bool use = link->get_bool("xp.feed");
				if (ui::toggle((format(tr("Use %s's depth and motion"), "X-Plane") + "###xp-feed").c_str(), &use))
					link->set("xp.feed", use);
				ui::status_row(ui::Icon::performance, tr("Now"), link->get("xp.use").c_str(), link->get("xp.use") == "In use" ? ui::Tone::good : ui::Tone::neutral);
				ui::note(format(tr("Gives neural rendering and frame generation %s's real depth and motion instead of estimates. Move the camera for a few seconds so the check can pass. In the cockpit the windscreen hides the depth outside, so there frame generation only follows your head's turn. Turn it off to go back to how it was."), "X-Plane").c_str());
				bool camera = link->get_bool("xp.fgCamera");
				if (ui::toggle((format(tr("Give frame generation %s's camera (experimental)"), "X-Plane") + "###xp-fgcam").c_str(), &camera))
					link->set("xp.fgCamera", camera);
				ui::note(format(tr("With the switch above on, frame generation is also told where %s's camera is and how wide it sees, instead of a stand-in."), "X-Plane").c_str());
				ImGui::Separator();
				bool dlaa = link->get_bool("xp.jitter");
				if (ui::toggle((tr("DLAA (experimental)") + std::string("###xp-dlaa")).c_str(), &dlaa))
					link->set("xp.jitter", dlaa);
				const std::string dlaaNow = link->get("xp.dlaa");
				ui::status_row(ui::Icon::display, tr("Now"), dlaaNow.c_str(), dlaaNow == "In use" ? ui::Tone::good : ui::Tone::neutral);
				ui::note(format(tr("DLSS as anti-aliasing at full resolution: %s's scene is shifted by a fraction of a pixel each frame, and DLSS is told how far, so it rebuilds fine detail over several frames. Needs the switch above, and anti-aliasing (MSAA) off in %s's settings. Outside views only, for now. Save settings to keep it."), "X-Plane", "X-Plane").c_str());
				ImGui::Separator();
				bool fsr = link->get_bool("xp.fsr");
				if (ui::toggle((format(tr("Watch %s's FSR step (experimental)"), "X-Plane") + "###xp-fsr").c_str(), &fsr))
					link->set("xp.fsr", fsr);
				ui::status_row(ui::Icon::display, tr("Seen"), link->get("xp.fsrSeen").c_str(), ui::Tone::neutral);
				ui::note(format(tr("Only looks, and changes nothing: it notes where %s upscales its picture with FSR, so DLSS Quality, Balanced and Performance can take its place in a later version. Turn FSR on in %s (Rendering resolution below full), fly for a minute, then send logs. Save settings and start %s again to use it."), "X-Plane", "X-Plane", "X-Plane").c_str());
			});

		if (menu.otherCard.empty())
			draw_upscaling(menu, host);
	}
}
