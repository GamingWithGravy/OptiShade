// Neural rendering: DLSS 5 in Fusion Engine. Start it, pick a look, fine-tune.
// Every value is read from and written to Fusion Engine through its control
// interface, so the menu always shows what the game is really using.
#include "menu.h"
#include "widgets.h"
#include "i18n.h"
#include "benchmark.h"
#include "perf_test.h"
#include "host.h"

#include <algorithm>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <iterator>
#include <string>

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

		// OptiShade's looks for neural rendering: a style plus three strengths.
		struct NeuralLook
		{
			const char *name;
			const char *description;
			int style; // 0 Standard, 1 Natural, 2 Cinematic
			float intensity, structure, tone;
		};

		// Names and descriptions are translated where shown.
		constexpr NeuralLook LOOKS[] = {
			{ TR_MARK("Subtle"), TR_MARK("A light touch. Keeps the game's own look."), 1, 0.55f, 0.85f, 0.60f },
			{ TR_MARK("Natural"), TR_MARK("Realistic light and detail."), 1, 0.85f, 1.00f, 0.90f },
			{ TR_MARK("Standard"), TR_MARK("The model's own balance."), 0, 1.00f, 1.00f, 1.00f },
			{ TR_MARK("Cinematic"), TR_MARK("Film-like contrast and colour."), 2, 1.00f, 1.10f, 1.20f },
			{ TR_MARK("Dramatic"), TR_MARK("Strong cinematic grade."), 2, 1.35f, 1.30f, 1.45f },
		};
		constexpr const char *STYLES[] = { TR_MARK("Standard"), TR_MARK("Natural"), TR_MARK("Cinematic") };

		struct NeuralState
		{
			bool enabled = false, fileFound = false, skin = false, beforeUpscale = false;
			int style = 0, passes = 1;
			float intensity = 1.0f, structure = 1.0f, tone = 1.0f;
		};

		NeuralState read(const FusionLink &link)
		{
			NeuralState s;
			s.enabled = link.get_bool("nr.enabled");
			s.fileFound = link.get_bool("nr.fileFound");
			s.skin = link.get_bool("nr.skinProtection");
			s.beforeUpscale = link.get_bool("nr.beforeUpscale");
			s.style = link.get_int("nr.style");
			s.passes = link.get_int("nr.passes", 1);
			s.intensity = link.get_float("nr.intensity", 1.0f);
			s.structure = link.get_float("nr.structure", 1.0f);
			s.tone = link.get_float("nr.tone", 1.0f);
			return s;
		}

		bool close_to(float a, float b) { return std::fabs(a - b) < 0.01f; }

		// The OptiShade look these settings match, or -1 for the user's own mix.
		int matching_look(const NeuralState &s)
		{
			for (int i = 0; i < static_cast<int>(std::size(LOOKS)); ++i)
			{
				const NeuralLook &l = LOOKS[i];
				if (l.style == s.style && close_to(l.intensity, s.intensity) && close_to(l.structure, s.structure) && close_to(l.tone, s.tone))
					return i;
			}
			return -1;
		}

		void draw_status(const FusionLink &link, const NeuralState &s)
		{
			ui::card("##nrstatus", tr("DLSS 5 neural rendering"), tr("Runs inside Fusion Engine on NVIDIA RTX cards"), [&] {
				ui::setting_row(tr("Neural rendering"), s.fileFound ? tr("Changes show in the game straight away.") : tr("Needs the neural rendering model first (see below)."), [&] {
					bool on = s.enabled;
					ImGui::BeginDisabled(!s.fileFound && !s.enabled);
					if (ui::switch_pill("##nron", &on))
					{
						link.set("nr.enabled", on);
					}
					ImGui::EndDisabled();
				});
				ImGui::Separator();
				ui::status_row(ui::Icon::neural, tr("Neural model"), s.fileFound ? tr("Found") : tr("Not found"), s.fileFound ? ui::Tone::good : ui::Tone::warn);
				// Whether the model really runs on the picture now, and how.
				const bool running = link.get_bool("nr.running");
				const std::string failure = link.get("nr.failure");
				if (s.enabled)
				{
					std::string text = running ? tr("Running") : !failure.empty() ? failure : link.get("nr.feedWanted") == "1" ? tr("Starting on the finished picture") : tr("Waiting for the game's upscaler");
					const std::string size = link.get("nr.size");
					const std::string gpu = link.get("nr.gpuMs");
					if (running && !size.empty())
						text += "  ·  " + size;
					if (running && !gpu.empty())
					{
						char ms[24];
						std::snprintf(ms, sizeof(ms), "  ·  %.1f ms", std::strtof(gpu.c_str(), nullptr));
						text += ms;
					}
					// VR draws one picture for each eye.
					if (const int pictures = link.get_int("nr.pictures"); running && pictures > 1)
						text += "  ·  " + format(trn("%d picture", "%d pictures", pictures), pictures);
					ui::status_row(ui::Icon::check, tr("Model"), text.c_str(), running ? ui::Tone::good : failure.empty() ? ui::Tone::neutral : ui::Tone::bad);
					const std::string model = link.get("nr.model");
					const std::string route = link.get("nr.route");
					if (!model.empty() && !route.empty())
					{
						const std::string detail = format(route == "direct" ? tr("%s, run directly (adapted model)") : tr("%s, through NVIDIA's driver"), model.c_str());
						ui::status_row(ui::Icon::info, tr("Version"), detail.c_str());
					}
				}
				if (const int path = link.get_int("nr.path"); s.enabled && path > 0)
					ui::status_row(ui::Icon::layers, tr("Works from"), path == 1 ? tr("The game's own upscaler") : link.get_int("nr.every", 1) > 1 ? tr("The finished picture, once per game frame") : tr("The finished picture (the game isn't using an upscaler)"), ui::Tone::good);
				const std::string upscaler = link.get("upscaler.name");
				const std::string render = link.get("upscaler.render");
				const std::string output = link.get("upscaler.output");
				ui::status_row(ui::Icon::display, tr("Upscaler"), upscaler.empty() ? tr("Waiting for the game") : upscaler.c_str(), upscaler.empty() ? ui::Tone::neutral : ui::Tone::good);
				if (!render.empty() && !output.empty())
				{
					const std::string sizes = format(tr("%s  to  %s"), render.c_str(), output.c_str());
					ui::status_row(ui::Icon::layers, tr("Resolution"), sizes.c_str());
				}
				if (!s.fileFound)
					ui::note(format(tr("The neural rendering model (%s) isn't in this game. Close the game, then add the model in the launcher, under Components."), "nvngx_dlssnr.dll").c_str());
			});
		}

		void draw_looks(const FusionLink &link, const NeuralState &s)
		{
			const int current = matching_look(s);
			ui::card("##nrlooks", tr("Look"), current < 0 ? tr("Your own settings") : tr("Pick a starting point, then fine-tune below"), [&] {
				const float u = ImGui::GetFontSize();
				const float spacing = ImGui::GetStyle().ItemSpacing.x;
				const float width = ImGui::GetContentRegionAvail().x;
				// Five to a row when there's room for the longest name (longer in some languages), else three.
				float widest = 0.0f;
				for (const NeuralLook &l : LOOKS)
					widest = std::max(widest, ui::strong_width(u, tr(l.name)) + u * 1.6f);
				const int perRow = width > u * 30.0f && (width - spacing * 4) / 5 >= widest ? 5 : 3;
				const float tile = (width - spacing * (perRow - 1)) / perRow;
				for (int i = 0; i < static_cast<int>(std::size(LOOKS)); ++i)
				{
					if (i % perRow != 0)
						ImGui::SameLine();
					const NeuralLook &l = LOOKS[i];
					const bool active = i == current;
					ImGui::PushID(i);
					if (active)
						ImGui::PushStyleColor(ImGuiCol_Button, ImGui::GetStyleColorVec4(ImGuiCol_ButtonActive));
					if (ui::button(with_id(tr(l.name), "look").c_str(), ImVec2(tile, ImGui::GetFrameHeight() * 1.6f)))
					{
						link.set("nr.style", l.style);
						link.set("nr.intensity", l.intensity);
						link.set("nr.structure", l.structure);
						link.set("nr.tone", l.tone);
					}
					if (active)
						ImGui::PopStyleColor();
					if (ImGui::IsItemHovered())
						ImGui::SetTooltip("%s", tr(l.description));
					ImGui::PopID();
				}
			});
		}

		void draw_tuning(const FusionLink &link, const NeuralState &s)
		{
			ui::card("##nrtune", tr("Fine-tune"), nullptr, [&] {
				ui::setting_row(tr("Style"), tr("The model's overall grade."), [&] {
					const int style = s.style < 0 || s.style > 2 ? 0 : s.style;
					if (ImGui::BeginCombo("##style", tr(STYLES[style])))
					{
						for (int i = 0; i < 3; ++i)
							if (ImGui::Selectable(with_id(tr(STYLES[i]), i).c_str(), i == style))
							{
								link.set("nr.style", i);
							}
						ImGui::EndCombo();
					}
				});
				ImGui::Separator();
				ui::setting_row(tr("Strength"), tr("How strongly the picture is enhanced. 1 is the model's default."), [&] {
					float v = s.intensity;
					if (ui::track_settled("##intensity", &v, 0.0f, 2.0f))
					{
						link.set("nr.intensity", v);
					}
				});
				ImGui::Separator();
				ui::setting_row(tr("Detail"), tr("Fine detail and local contrast."), [&] {
					float v = s.structure;
					if (ui::track_settled("##structure", &v, 0.0f, 2.0f))
					{
						link.set("nr.structure", v);
					}
				});
				ImGui::Separator();
				ui::setting_row(tr("Lighting"), tr("Broad changes to light and shadow."), [&] {
					float v = s.tone;
					if (ui::track_settled("##tone", &v, 0.0f, 2.0f))
					{
						link.set("nr.tone", v);
					}
				});
				ImGui::Separator();
				ui::setting_row(tr("Protect skin"), tr("Keeps faces closer to the game's own look."), [&] {
					bool v = s.skin;
					if (ui::switch_pill("##skin", &v))
					{
						link.set("nr.skinProtection", v);
					}
				});
				if (!link.get("nr.night").empty())
				{
					ImGui::Separator();
					ui::setting_row(tr("Dark scenes"), link.get_bool("nr.darkNow") ? tr("Working now: brightens this scene for the model, keeping blacks, lights and colours.") : tr("Brightens night scenes for the model, keeping blacks, lights and colours. 0 turns it off."), [&] {
						float v = link.get_float("nr.night", 1.0f);
						if (ui::track("##night", &v, 0.0f, 1.0f))
							link.set("nr.night", v);
					});
				}
			});
		}

		// The model's own resolution: most of its cost. Only with a Fusion Engine that has the setting.
		void draw_resolution(const FusionLink &link)
		{
			const float scale = link.get_float("nr.scale", 0.0f);
			if (scale <= 0.0f)
				return;
			static const struct { const char *name; float scale; } LEVELS[] = {
				{ TR_MARK("Full"), 1.0f }, { TR_MARK("Quality (75%)"), 0.75f }, { TR_MARK("Balanced (67%)"), 0.67f }, { TR_MARK("Performance (50%)"), 0.5f } };
			ui::card("##nrscale", tr("Performance"), tr("Neural rendering is the heaviest part of the frame on most cards"), [&] {
				// Automatic (a Fusion Engine that has it): about 2560x1440 for a larger picture, full size for a smaller one.
				const std::string automatic = link.get("nr.scaleAuto");
				ui::setting_row(tr("Model resolution"), automatic.empty() ? tr("The game's picture stays at full resolution. Lower is faster, with less fine detail from the model.")
					: tr("The game's picture stays at full resolution. Lower is faster, with less fine detail from the model. Automatic works at about 2560x1440 on a larger picture, like a 4K game without an upscaler."), [&] {
					const char *shown = tr("Custom");
					for (const auto &l : LEVELS)
						if (close_to(l.scale, scale))
							shown = tr(l.name);
					if (automatic == "1")
						shown = tr("Automatic");
					if (ImGui::BeginCombo("##nrscalepick", shown))
					{
						if (!automatic.empty() && ImGui::Selectable(with_id(tr("Automatic"), "auto").c_str(), automatic == "1"))
							link.set("nr.scaleAuto", 1);
						for (int i = 0; i < static_cast<int>(std::size(LEVELS)); ++i)
							if (ImGui::Selectable(with_id(tr(LEVELS[i].name), i).c_str(), automatic != "1" && close_to(LEVELS[i].scale, scale)))
							{
								link.set("nr.scale", LEVELS[i].scale);
							}
						ImGui::EndCombo();
					}
				});
			});
		}

		// Power: neural rendering keeps a card at its limit while there are frames to make. Only with a Fusion
		// Engine that has the power guard.
		void draw_power(const FusionLink &link, const NeuralState &s)
		{
			const std::string target = link.get("nr.coolTarget");
			if (target.empty())
				return;
			static const struct { const char *name; int percent; } LEVELS[] = {
				{ TR_MARK("Off (no limit)"), 0 }, { TR_MARK("Light (85%)"), 85 }, { TR_MARK("Balanced (75%)"), 75 }, { TR_MARK("Cool (65%)"), 65 }, { TR_MARK("Coolest (55%)"), 55 } };
			ui::card("##nrpower", tr("Power and heat"), tr("Limits your graphics card's power while neural rendering runs"), [&] {
				const int percent = std::atoi(target.c_str());
				ui::setting_row(tr("Power limit"), tr("A share of your card's own power limit. Lowering the card's limit in the launcher (Driver settings) costs fewer frames."), [&] {
					const char *shown = tr("Custom");
					for (const auto &l : LEVELS)
						if (l.percent == percent)
							shown = tr(l.name);
					if (ImGui::BeginCombo("##nrcool", shown))
					{
						for (const auto &l : LEVELS)
							if (ImGui::Selectable(with_id(tr(l.name), l.percent).c_str(), l.percent == percent))
							{
								link.set("nr.coolTarget", l.percent);
							}
						ImGui::EndCombo();
					}
				});
				// Balanced is what OptiShade sets until the player picks a level or keeps a Best settings result.
				if (percent == 75)
					ui::note(tr("Set for you: Balanced holds your card at three quarters of its power limit while neural rendering runs, for less heat and noise. Pick another level here, or run Best settings for this PC on the Performance page."));
				// Over the limit with the model already small: the rest is the game and frame generation, which this can't hold back.
				{
					const int power = link.get_int("nr.coolPower", -1), wanted = link.get_int("nr.coolWanted", -1);
					const float model = link.get_float("nr.coolModel", 1.0f);
					if (percent > 0 && s.enabled && power > 0 && wanted > 0 && power > wanted * 1.05f && model <= 0.68f)
						ui::note(format(tr("%d W now, over the %d W limit, with the model already small: the rest is the game itself and frame generation. A frame rate lock (Performance), DLAA off or lower game settings bring it down further."), power, wanted).c_str());
				}
				const int card = link.get_int("nr.coolCard");
				if (percent > 0 && s.enabled && card > 0)
				{
					ui::note(format(tr("Your card's own %d W limit already keeps it in check (%d W now), so nothing is held back here."), card, link.get_int("nr.coolPower", -1)).c_str());
				}
				else if (percent > 0)
				{
					static const char *const WAYS[] = { TR_MARK("The model, then frames"), TR_MARK("The frame rate only"), TR_MARK("The model's resolution") };
					const int first = (std::max)(0, (std::min)(2, link.get_int("nr.coolFirst", 2)));
					ui::setting_row(tr("What gives way"), first == 2 ? tr("You keep the frame rate you get with the full model. Only the model's resolution drops, never the game's.") : tr("The frame rate can drop to the number below."), [&] {
						if (ImGui::BeginCombo("##nrcoolfirst", tr(WAYS[first])))
						{
							for (const int way : { 2, 0, 1 })
								if (ImGui::Selectable(with_id(tr(WAYS[way]), way).c_str(), first == way)) { link.set("nr.coolFirst", way); }
							ImGui::EndCombo();
						}
					});
					if (first != 2)
						ui::setting_row(tr("Never below"), tr("Frames a second before frame generation."), [&] {
						static const int FLOORS[] = { 24, 30, 40, 50, 60 };
						const int floor = static_cast<int>(link.get_float("nr.coolMinFps", 30.0f) + 0.5f);
						if (ImGui::BeginCombo("##nrcoolfloor", (std::to_string(floor) + " FPS").c_str()))
						{
							for (const int f : FLOORS)
								if (ImGui::Selectable((std::to_string(f) + " FPS").c_str(), f == floor)) { link.set("nr.coolMinFps", f); }
							ImGui::EndCombo();
						}
					});
					const int watts = link.get_int("nr.coolPower", -1);
					if (s.enabled && watts > 0)
					{
						const float model = link.get_float("nr.coolModel", 1.0f);
						const float cap = link.get_float("nr.coolFps", 0.0f);
						const bool lowest = link.get_bool("nr.coolSpent");
						const std::string text = lowest
							? format(tr("%d W: as low as it goes in this scene (aiming for %d W)"), watts, link.get_int("nr.coolWanted"))
							: format(tr("%d W, aiming for %d W or less"), watts, link.get_int("nr.coolWanted"));
						ui::status_row(ui::Icon::performance, tr("Now"), text.c_str(), lowest ? ui::Tone::neutral : watts > link.get_int("nr.coolWanted") * 1.06f ? ui::Tone::warn : ui::Tone::good);
						if (model < 0.99f || cap > 0.0f)
						{
							// What gives way now, as one sentence: the model's share, one pass, and the frame rate kept or held.
							const int share = static_cast<int>(model * 100.0f + 0.5f);
							const int fps = static_cast<int>(cap + 0.5f);
							const bool onePass = link.get_bool("nr.coolOnePass");
							const bool kept = first == 2;
							std::string doing;
							if (model < 0.99f && cap > 0.0f)
							{
								if (onePass)
									doing = format(kept ? tr("Model at %d%% of your setting, with one pass, frame rate kept at about %d") : tr("Model at %d%% of your setting, with one pass, frame rate held at about %d"), share, fps);
								else
									doing = format(kept ? tr("Model at %d%% of your setting, frame rate kept at about %d") : tr("Model at %d%% of your setting, frame rate held at about %d"), share, fps);
							}
							else if (model < 0.99f)
								doing = format(onePass ? tr("Model at %d%% of your setting, with one pass") : tr("Model at %d%% of your setting"), share);
							else
								doing = format(kept ? tr("Frame rate kept at about %d") : tr("Frame rate held at about %d"), fps);
							ui::note(doing.c_str());
						}
						if (link.get_bool("nr.coolVr"))
							ui::note(tr("You're in VR, so the frame rate is never held back. Only the model gives way."));
						if (link.get_bool("nr.coolSpent"))
							ui::note(tr("The model can't give any more. The rest is the game and frame generation. To go lower, set your card's power limit in the launcher (Driver settings): it always holds and costs fewer frames. Lower game settings help too."));
					}
				}
				const std::string half = link.get("nr.halfRate");
				if (half == "0" || half == "1")
				{
					ui::setting_row(tr("Every second frame (experimental)"), tr("The model runs on every other frame and carries its changes across the ones between. Saves almost half the model's power and uses a little more graphics memory."), [&] {
						bool on = half == "1";
						if (ui::switch_pill("##nrhalf", &on))
							link.set("nr.halfRate", on);
					});
					if (half == "1" && !link.get_bool("nr.halfRateNow"))
						ui::note(tr("Not in use right now. This game may not work with it."));
					else if (half == "1" && link.get_int("nr.passes", 1) == 1)
						ui::note(tr("With one pass, every other frame takes longer: a frame rate limit evens it out. With two passes, they take turns and frames stay even."));
				}
				const std::string still = link.get("nr.still");
				if (still == "0" || still == "1")
				{
					ui::setting_row(tr("Fewer runs when the view is still (experimental)"), tr("While the view barely moves (cruising, the autopilot, a still cockpit) the model runs on one frame in 2 or 3 and its changes are carried across the others. Back to every frame as soon as you turn."), [&] {
						bool on = still == "1";
						if (ui::switch_pill("##nrstill", &on))
							link.set("nr.still", on);
					});
					if (still == "1")
					{
						const int every = link.get_int("nr.stillNow");
						ui::status_row(ui::Icon::performance, tr("Now"), every > 1 ? format(tr("The model runs on one frame in %d"), every).c_str() : tr("Every frame (the view is moving)"), every > 1 ? ui::Tone::good : ui::Tone::neutral);
					}
				}
				const std::string smoothing = link.get("nr.feedSmoothing");
				// X-Plane has its own DLAA (Performance page), which does this properly: here the switch is shown only
				// while it is on, so it can be turned off (both on ran DLSS over the whole picture for nothing).
				const bool xplane = link.get_bool("xp.enabled");
				if ((smoothing == "0" && !xplane) || smoothing == "1")
					ui::setting_row(tr("DLSS anti-aliasing first"), xplane ? format(tr("Runs DLSS over the whole picture on every frame, which uses a lot of power. In %s use DLAA on the Performance page instead, and turn this off."), "X-Plane").c_str() : tr("This game has no DLSS. On smooths the picture before the model but uses a lot more power. Off is cooler and sharper."), [&] {
						bool on = smoothing == "1";
						if (ui::switch_pill("##nrfeedsmooth", &on))
						{
							link.set("nr.feedSmoothing", on);
						}
					});
			});
		}

		// Graphics memory: what the game has and may have, and what the model gave back when that ran out.
		void draw_memory(const FusionLink &link, const NeuralState &s)
		{
			const std::string guard = link.get("nr.memGuard");
			if (guard.empty())
				return;
			ui::card("##nrmemory", tr("Graphics memory"), tr("What the game uses, including the model and frame generation"), [&] {
				const int used = link.get_int("nr.memUsed", -1), budget = link.get_int("nr.memBudget", -1);
				if (used > 0 && budget > 0)
				{
					const std::string text = format(tr("%.1f GB of the %.1f GB Windows allows"), used / 1024.0f, budget / 1024.0f);
					ui::status_row(ui::Icon::layers, tr("Now"), text.c_str(), used > budget ? ui::Tone::warn : ui::Tone::good);
				}
				ui::setting_row(tr("Memory guard"), tr("Running out of graphics memory causes stutter. When that happens, the model frees some up: extra passes first, then its resolution. If there's room, nothing changes."), [&] {
					bool on = guard == "1";
					if (ui::switch_pill("##nrmemguard", &on))
						link.set("nr.memGuard", on);
				});
				if (s.enabled && guard == "1")
				{
					const float model = link.get_float("nr.memModel", 1.0f);
					const bool one = link.get_bool("nr.memOnePass");
					const int share = static_cast<int>(model * 100.0f + 0.5f);
					if (model < 0.99f)
						ui::note(format(one ? tr("Model at %d%% of your setting with one pass, to make room.") : tr("Model at %d%% of your setting, to make room."), share).c_str());
					else if (one)
						ui::note(tr("Model with one pass, to make room."));
					if (const int held = link.get_int("nr.memHeld"); held > 0 && !one)
						ui::note(format(tr("Passes held at %d: there isn't graphics memory for more."), held).c_str());
					if (link.get_bool("nr.memSpent"))
						ui::note(tr("The model can't free any more. Lower the game's texture setting or resolution, or turn off frame generation."));
				}
			});
		}

		// Before / after: the only way to see a small difference. Never saved.
		void draw_compare(const FusionLink &link)
		{
			ui::card("##nrcompare", tr("Before and after"), tr("The original on one side, neural rendering on the other"), [&] {
				ui::setting_row(tr("Split view"), tr("Shows until you turn it off or close the game."), [&] {
					bool on = link.get_int("nr.compare") == 2;
					if (ui::switch_pill("##nrsplit", &on))
						link.set("nr.compare", on ? 2 : 0);
				});
				if (link.get_int("nr.compare") == 2)
				{
					ImGui::Separator();
					ui::setting_row(tr("Where it splits"), nullptr, [&] {
						float v = link.get_float("nr.split", 0.5f);
						if (ui::track("##nrsplitat", &v, 0.0f, 1.0f))
							link.set("nr.split", v);
					});
				}
			});
		}

		// HDR games: how bright the picture is when the model sees it. Too bright or too dark and
		// the model has little to work on, so neural rendering looks weak.
		void draw_brightness(const FusionLink &link)
		{
			const std::string hdr = link.get("nr.hdr");
			ui::card("##nrhdr", tr("HDR brightness"), hdr == "0" ? tr("This game is SDR, so this isn't used") : tr("If neural rendering looks weak in an HDR game, change this"), [&] {
				ImGui::BeginDisabled(hdr == "0");
				const int mode = link.get_int("nr.brightnessMode");
				ui::setting_row(tr("Fit to the model"), tr("Automatic follows the picture. Game uses the game's own exposure, when it gives one."), [&] {
					static const struct { const char *name; int mode; } MODES[] = { { TR_MARK("Automatic"), 3 }, { TR_MARK("Game"), 1 }, { TR_MARK("Fixed"), 0 } };
					const char *shown = tr("Fixed");
					for (const auto &m : MODES)
						if (m.mode == mode)
							shown = tr(m.name);
					if (ImGui::BeginCombo("##nrbrightmode", shown))
					{
						for (const auto &m : MODES)
							if (ImGui::Selectable(with_id(tr(m.name), m.mode).c_str(), m.mode == mode))
							{
								link.set("nr.brightnessMode", m.mode);
							}
						ImGui::EndCombo();
					}
				});
				ImGui::Separator();
				// The useful range covers several powers of two, so the track moves in those.
				const float value = link.get_float("nr.brightness", 1.0f);
				ui::setting_row(mode == 0 ? tr("White level") : tr("Adjust"), mode == 0 ? tr("Higher gives the model a darker picture.") : tr("Tunes the fit by hand."), [&] {
					float stops = std::log2(value > 0.001f ? value : 0.001f);
					if (ui::track("##nrbright", &stops, mode == 0 ? -2.0f : -5.0f, mode == 0 ? 11.0f : 10.0f, "%.1f"))
					{
						link.set("nr.brightness", std::exp2(stops));
					}
				});
				ImGui::EndDisabled();
			});
		}

		// The model's result as it is put back over the game's picture: how much of its colour and detail is kept,
		// and how far it may brighten highlights.
		void draw_fine_tuning(const FusionLink &link)
		{
			// In every game where neural rendering runs: colour kept, detail kept and the highlight guard work on every route
			// (players asked for the colour one in games with their own DLSS too). Highlight protection is the feed's own.
			const bool feed = link.get("nr.feedLoaded") == "1";
			if (link.get("nr.enabled").empty())
				return;
			ui::card("##nrfine", tr("Fine-tuning"), tr("How the model's picture is put back over the game's"), [&] {
				ui::setting_row(tr("Colour kept"), tr("How much of the model's colour change is kept. Lower keeps the game's own colours."), [&] {
					float v = link.get_float("nr.colourKept", 1.0f);
					if (ui::track("##nrcolourkept", &v, 0.0f, 2.0f, "%.2f"))
						link.set("nr.colourKept", v);
				});
				ImGui::Separator();
				ui::setting_row(tr("Detail kept"), tr("How much of the model's detail and lighting is kept."), [&] {
					float v = link.get_float("nr.detailKept", 1.0f);
					if (ui::track("##nrdetailkept", &v, 0.0f, 2.0f, "%.2f"))
						link.set("nr.detailKept", v);
				});
				ImGui::Separator();
				ui::setting_row(tr("Highlight guard"), tr("How many times brighter the model may make a part of the picture. Lower stops glowing lights and skies."), [&] {
					float v = link.get_float("nr.highlightGuard", 2.0f);
					if (ui::track("##nrguard", &v, 1.0f, 8.0f, "%.1fx"))
						link.set("nr.highlightGuard", v);
				});
				if (feed && link.get("nr.hdr") != "0" && link.get_int("nr.brightnessMode") == 3)
				{
					ImGui::Separator();
					ui::setting_row(tr("Highlight protection"), tr("With automatic HDR brightness: how much the brightest parts are left out when the fit is measured."), [&] {
						float v = link.get_float("nr.highlightProtection", 0.0f);
						if (ui::track("##nrprotect", &v, 0.0f, 100.0f, "%.0f%%"))
							link.set("nr.highlightProtection", v);
					});
				}
			});
		}

		void draw_quality(const FusionLink &link, const NeuralState &s)
		{
			ui::card("##nrquality", tr("Quality and speed"), nullptr, [&] {
				ui::setting_row(tr("Model passes"), tr("More passes refine the picture further and cost more GPU time."), [&] {
					int v = s.passes;
					if (ui::track_int("##passes", &v, 1, 5))
					{
						link.set("nr.passes", v);
					}
				});
				const std::string turns = link.get("nr.turns");
				if (turns == "0" || turns == "1")
				{
					ImGui::Separator();
					ui::setting_row(tr("Passes take turns (experimental)"), tr("With 2 or more passes, one pass runs each frame and the others' changes are carried along. More passes for about the cost of one."), [&] {
						bool on = turns == "1";
						if (ui::switch_pill("##nrturns", &on))
							link.set("nr.turns", on);
					});
					if (turns == "1" && s.passes >= 2)
						if (const int every = link.get_int("nr.turnsNow"); every >= 2)
							ui::status_row(ui::Icon::performance, tr("Now"), format(tr("Each pass runs on one frame in %d"), every).c_str(), ui::Tone::good);
				}
				ImGui::Separator();
				ui::setting_row(tr("Before upscaling"), tr("Runs on the lower render resolution. Faster, slightly softer."), [&] {
					bool v = s.beforeUpscale;
					if (ui::switch_pill("##before", &v))
					{
						link.set("nr.beforeUpscale", v);
					}
				});
				// GlassFix redraws the cockpit screens after DLSS: with the model on the lower resolution picture before
				// it, cockpit screens can show marks that the outside view doesn't.
				if (s.beforeUpscale && GetModuleHandleW(L"glass-cockpit-dlss-fix.addon64") != nullptr)
					ui::note(tr("With GlassFix in this game, Before upscaling can leave marks on cockpit screens. If you see any, turn Before upscaling off."));
			});
		}
	}

	namespace
	{
		// Best settings for this PC: the goal, the button, and what the last run found (benchmark.cpp).
		void draw_best(Menu &menu, Host &host, const FusionLink &link, const NeuralState &s)
		{
			static int goal = static_cast<int>(bench::Goal::balanced);
			static const struct { const char *name; const char *help; } GOALS[] = {
				{ TR_MARK("Best look"), TR_MARK("The best picture that costs at most about a third of your frame rate.") },
				{ TR_MARK("Balanced"), TR_MARK("A great picture that costs at most about a fifth of your frame rate, with graphics memory to spare.") },
				{ TR_MARK("Light"), TR_MARK("The least power and graphics memory that still looks good.") } };
			ui::card("##nrbest", tr("Best settings for this PC"), tr("Measures your game and picks the model's settings for you"), [&] {
				const bench::Result &r = bench::result();
				ui::setting_row(tr("Goal"), tr(GOALS[goal].help), [&] {
					if (ImGui::BeginCombo("##nrbestgoal", tr(GOALS[goal].name)))
					{
						for (int i = 0; i < static_cast<int>(std::size(GOALS)); ++i)
							if (ImGui::Selectable(with_id(tr(GOALS[i].name), i).c_str(), i == goal))
								goal = i;
						ImGui::EndCombo();
					}
				});
				ImGui::Separator();
				const bool running = link.get_bool("nr.running");
				ui::setting_row(tr("Find my best settings"), tr("Optional. Start it in a flight or a drive, not in the game's menus: it measures what's on screen. Takes about two minutes with the menu closed. Keep a steady view (the autopilot helps). Nothing is saved until you keep the result."), [&] {
					if (ui::primary_button(with_id(tr("Start"), "nrbeststart").c_str(), ImVec2(-1.0f, 0), s.enabled && running && !bench::running()))
						bench::request(static_cast<bench::Goal>(goal));
				});
				if (!s.enabled || !running)
					ui::note(tr("Turn neural rendering on and wait until it's running first."));
				if (r.done && !r.kept && r.chosen >= 0)
				{
					ImGui::Separator();
					const bench::Candidate &c = r.tried[r.chosen];
					// FPS, and watts and graphics memory where they could be read.
					const auto numbers = [](float ms, int watts, int mb) {
						std::string text = format(tr("%d FPS"), bench::fps(ms));
						if (watts > 0)
							text += "  ·  " + format("%d W", watts);
						if (mb > 0)
							text += "  ·  " + format("%.1f GB", mb / 1024.0f);
						return text;
					};
					ui::status_row(ui::Icon::display, tr("Without neural rendering"), numbers(r.baseMs, r.baseWatts, r.baseMemMb).c_str());
					ui::status_row(ui::Icon::check, tr("Chosen"), (bench::describe(c) + "  ·  " + numbers(c.realMs, c.watts, c.memMb)).c_str(), ui::Tone::good);
					for (const bench::Candidate &t : r.tried)
						if (t.measured && &t != &c)
							ui::status_row(ui::Icon::layers, tr("Also tried"), (bench::describe(t) + "  ·  " + numbers(t.realMs, t.watts, t.memMb)).c_str());
					if (r.cpuBound)
						ui::note(tr("Your game waits on the processor, not the graphics card, so the full model costs almost no frames here."));
					else if (r.chosen == static_cast<int>(r.tried.size()) - 1 && bench::fps(c.realMs) < bench::fps(r.baseMs * 1.25f))
						ui::note(tr("Even the lightest settings cost more than your goal allows. Lower game settings or frame generation can help."));
					ui::note(tr("Change any of these below whenever you like."));
					const float half = (ImGui::GetContentRegionAvail().x - ImGui::GetStyle().ItemSpacing.x) * 0.5f;
					if (ui::primary_button(with_id(tr("Keep these"), "nrbestkeep").c_str(), ImVec2(half, 0)))
						bench::keep(menu, host);
					ImGui::SameLine();
					if (ui::button(with_id(tr("Back to mine"), "nrbestundo").c_str(), ImVec2(half, 0)))
						bench::undo(link);
				}
				else if (r.cancelled && !r.why.empty() && !r.kept)
					ui::note(r.why.c_str());
			});
		}
	}

	void draw_best_settings(Menu &menu, Host &host)
	{
		// Neural rendering's own benchmark where Fusion Engine runs it; otherwise frame generation and the frame rate lock.
		const FusionLink *link = host.fusion();
		if (!link || link->get("nr.enabled").empty() || !link->get_bool("nr.enabled"))
		{
			draw_best_without_neural(menu, host);
			return;
		}
		const NeuralState state = read(*link);
		ImGui::BeginDisabled(!state.enabled);
		draw_best(menu, host, *link, state);
		ImGui::EndDisabled();
	}

	// Drop-down of OptiShade's neural rendering looks (Home's quick controls).
	void neural_look_picker(const FusionLink &link)
	{
		const NeuralState s = read(link);
		const int current = matching_look(s);
		ImGui::BeginDisabled(!s.enabled);
		if (ImGui::BeginCombo("##nrlook", current < 0 ? tr("Your own settings") : tr(LOOKS[current].name)))
		{
			for (int i = 0; i < static_cast<int>(std::size(LOOKS)); ++i)
				if (ImGui::Selectable(with_id(tr(LOOKS[i].name), i).c_str(), i == current))
				{
					link.set("nr.style", LOOKS[i].style);
					link.set("nr.intensity", LOOKS[i].intensity);
					link.set("nr.structure", LOOKS[i].structure);
					link.set("nr.tone", LOOKS[i].tone);
				}
			ImGui::EndCombo();
		}
		ImGui::EndDisabled();
	}

	// "On · Cinematic", "Off", or what's missing.
	std::string neural_summary(const FusionLink &link)
	{
		const NeuralState s = read(link);
		if (Settings::neuralUnavailable && !s.enabled)
			return tr("Not available in this game yet");
		if (!s.fileFound && !s.enabled)
			return tr("Needs the neural rendering model");
		if (!s.enabled)
			return tr("Off");
		const int current = matching_look(s);
		return std::string(tr("On")) + "  ·  " + (current < 0 ? tr("Your own settings") : tr(LOOKS[current].name));
	}

	void draw_neural(Menu &menu, Host &host)
	{
		ui::page_title(tr("Neural rendering"), tr("Turn on DLSS 5, pick a look and fine-tune it while you play."));

		const FusionLink *link = host.fusion();
		if (!link)
		{
			ui::card("##neural", "DLSS 5", tr("Neural rendering"), [&] {
				const bool installed = fusion_engine_loaded(menu.settings);
				ui::status_row(ui::Icon::neural, "Fusion Engine", fusion_state(menu.settings), ui::Tone::neutral);
				ui::note(installed && smooth_motion_on() ? tr("Turn off Smooth Motion, RTX HDR and RTX Dynamic Vibrance for this game in the NVIDIA App (any of them stops OptiShade's frame generation and neural rendering here), then start the game again.") : installed ? tr("Fusion Engine hasn't started in this game, so neural rendering isn't available. Check the game's graphics API in the launcher.")
				                   : tr("Neural rendering needs Fusion Engine. Add it to this game in the launcher."));
			});
			return;
		}

		const NeuralState state = read(*link);
		draw_status(*link, state);
		ImGui::BeginDisabled(!state.enabled);
		draw_looks(*link, state);
		draw_tuning(*link, state);
		draw_power(*link, state);
		draw_memory(*link, state);
		draw_resolution(*link);
		draw_compare(*link);
		draw_brightness(*link);
		draw_fine_tuning(*link);
		draw_quality(*link, state);
		ImGui::EndDisabled();
	}
}
