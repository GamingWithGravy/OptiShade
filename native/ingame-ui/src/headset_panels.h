#pragma once

// OptiShade: where the menu and the readout are drawn on the screen this frame, for OptiShade's panels in a VR headset.
// Fusion Engine copies those parts of the screen's picture (OptiShadeMenu_Panels) and the headset part shows them.

#include <imgui.h>

namespace panels
{
// A new frame: nothing is drawn yet.
void begin_frame();
// The menu window; the popups open now (lists, tooltips) are added to it by end_menu.
void menu(ImVec2 at, ImVec2 size);
void end_menu(ImGuiContext *context);
// The readout (frames a second and the hardware monitor).
void counter(ImVec2 at, ImVec2 size);
// The headset part's own counts, while VR runs: pictures the headset got a second, and those the game made.
bool rates(double &headset, double &game);
}
