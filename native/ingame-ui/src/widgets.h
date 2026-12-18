// Drawing pieces for the OptiShade menu, styled like the OptiShade launcher.
#pragma once

#include "theme.h"
#include <functional>

namespace optishade::ui
{
	void set_palette(const Palette &palette);
	// Bahnschrift (Bold SemiCondensed) for headings, labels and buttons, where the host has it; null: the menu's font.
	void set_heading_font(ImFont *font);
	ImFont *heading_font();
	// Where the next page title sits ("Manage", "Image effects"...), shown above it with the duotone bar.
	void set_trail(const char *trail);
	// Heavy text, like the launcher's headings.
	void strong_text(ImDrawList *draw, float size, ImVec2 at, ImU32 color, const char *text, const char *end = nullptr);
	float strong_width(float size, const char *text, const char *end = nullptr);
	// Leaf-cornered shapes, like the launcher's (big: the top-left and bottom-right radius).
	void leaf(ImDrawList *draw, ImVec2 min, ImVec2 max, ImU32 color, float big);
	void leaf_line(ImDrawList *draw, ImVec2 min, ImVec2 max, ImU32 color, float big, float thickness = 1.0f);
	void leaf_gradient(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 left, ImVec4 right, float big);
	// The duotone (accent, deep, warm) across a leaf-cornered box.
	void duo(ImDrawList *draw, ImVec2 min, ImVec2 max, float big, float alpha = 1.0f, bool vertical = false);
	// A section label in sentence case; returns the width drawn.
	float eyebrow(ImDrawList *draw, float size, ImVec2 at, ImU32 color, const char *text);
	// An eyebrow label as a layout item.
	void eyebrow_label(const char *text, const ImVec4 &color);
	// Seconds since the last UI frame (system clock, clamped to 0.1).
	float frame_delta();
	const Palette &colors();

	enum class Icon { home, performance, neural, effects, editor, settings, api, display, info, check, layers, search, chart, cockpit, keys };
	enum class Tone { neutral, good, warn, bad, accent };

	// Moves a remembered value toward target a little each frame; returns it.
	float ease(ImGuiID id, float target, float speed = 14.0f);

	// Rounded panel with a soft diagonal sheen and an optional border.
	void glass(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 color, float rounding, bool border = true);
	// Rounded fill blending left to right from one colour to another.
	void gradient(ImDrawList *draw, ImVec2 min, ImVec2 max, ImVec4 left, ImVec4 right, float rounding);
	// Small line icons, drawn so they stay crisp at any size.
	void icon(ImDrawList *draw, ImVec2 center, float radius, Icon kind, ImU32 color);

	// "OptiShade" with the accent O.
	void brand(float size);
	// Large page heading and one line of description.
	void page_title(const char *title, const char *description);
	// A panel with an uppercase heading and optional one-line description.
	void card(const char *id, const char *heading, const char *description, const std::function<void()> &contents);
	// Label (and help) on the left, control on the right.
	void setting_row(const char *label, const char *help, const std::function<void()> &control, float controlFraction = 0.42f);
	// Label on the left, animated switch on the right. Returns true when flipped.
	bool toggle(const char *label, bool *value, const char *help = nullptr);
	// Just the animated switch, drawn at the cursor. Returns true when flipped.
	bool switch_pill(const char *id, bool *value);
	// Thick track slider with a round knob. Returns true while changing.
	// Like track, but says a change only once the slider is let go (or a value is typed): for settings that are costly
	// to apply, such as the neural model's, which is made again for each new value.
	bool track_settled(const char *id, float *value, float minimum, float maximum, const char *format = "%.2f");
	bool track(const char *id, float *value, float minimum, float maximum, const char *format = "%.2f");
	bool track_int(const char *id, int *value, int minimum, int maximum, const char *format = "%d");
	// Icon, label, value, separator.
	void status_row(Icon kind, const char *label, const char *value, Tone tone = Tone::neutral);
	// Small rounded status label.
	void chip(const char *label, Tone tone);
	// Key label drawn as a keycap.
	void keycap(const char *label);
	// Muted wrapped text.
	void note(const char *text);
	// Gradient accent button with white text.
	// A favourite star: filled when on. Returns true when clicked.
	bool star_button(const char *id, bool on, float size);
	// Small round arrow buttons (previous / next).
	bool arrow_button(const char *id, bool left, float size);
	// onPress: acts as the button goes down, so a release the game window doesn't pass on can't lose it.
	bool primary_button(const char *label, ImVec2 size = ImVec2(0, 0), bool enabled = true, bool onPress = false);
	// A secondary button in the launcher's style (leaf corners, heading font). Same use as ImGui::Button.
	bool button(const char *label, const ImVec2 &size = ImVec2(0, 0));
#ifdef OPTISHADE_HARNESS
	// Test builds only: where the primary button with this label was last drawn, and whether it was enabled.
	struct TestTarget { const char *label = nullptr; bool found = false, enabled = false, hovered = false, active = false, clicked = false, blocked = false; int applied = 0; float left = 0, right = 0; ImVec2 at; };
	extern TestTarget g_testTarget;
#endif
	// Navigation item in the launcher's style. Returns true when clicked.
	bool nav_item(const char *label, Icon kind, bool active, float height);
	// Large clickable tile with an icon, title and one line of description.
	bool action_tile(const char *id, Icon kind, const char *title, const char *description, ImVec2 size);
}
