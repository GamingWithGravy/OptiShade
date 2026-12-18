// Developer only: the menu's own widgets driven frame by frame with the UI library's mouse events, no window or card.
//   WidgetsTest.exe
#include "../src/widgets.h"
#include <imgui_internal.h>

#include <cstdio>

using namespace optishade;

namespace
{
	int failed = 0;
	void check(bool ok, const char *what)
	{
		failed += ok ? 0 : 1;
		std::printf("%s %s\n", ok ? "ok  " : "FAIL", what);
	}

	struct Slider
	{
		float inUse = 1.0f; // what the setting is, as the page reads it each frame
		int applied = 0;    // how often the page passed a new value on
		ImVec2 min, max;

		void frame(ImVec2 mouse, bool down)
		{
			ImGuiIO &io = ImGui::GetIO();
			io.AddMousePosEvent(mouse.x, mouse.y);
			io.AddMouseButtonEvent(0, down);
			io.DeltaTime = 1.0f / 60.0f;
			ImGui::NewFrame();
			ImGui::SetNextWindowPos(ImVec2(0, 0));
			ImGui::SetNextWindowSize(ImVec2(600, 200));
			ImGui::Begin("page");
			ImGui::SetNextItemWidth(400);
			min = ImGui::GetCursorScreenPos();
			max = ImVec2(min.x + 400.0f - ImGui::GetFontSize() * 4.15f, min.y + ImGui::GetFrameHeight());
			float v = inUse;
			if (ui::track_settled("##strength", &v, 0.0f, 2.0f))
			{
				inUse = v;
				++applied;
			}
			ImGui::End();
			ImGui::Render();
		}
	};
}

int main()
{
	ImGui::CreateContext();
	ImGuiIO &io = ImGui::GetIO();
	io.DisplaySize = ImVec2(800, 600);
	ImFontAtlasBuildSetupFontLoader(io.Fonts, ImFontAtlasGetFontLoaderForStbTruetype()); // the library's own: no FreeType here
	io.BackendFlags |= ImGuiBackendFlags_RendererHasTextures; // nothing is drawn: the font's pictures are never uploaded

	Slider s;
	// Find where the slider is: its left end is at the window padding.
	const ImVec2 rest(700, 500);
	for (int i = 0; i < 3; ++i)
		s.frame(rest, false);
	const float y = (s.min.y + s.max.y) * 0.5f;
	const float left = s.min.x, right = s.max.x;
	std::printf("slider %.0f..%.0f at %.0f\n", left, right, y);

	// Press near the left, drag right over 40 frames, let go.
	s.frame(ImVec2(left + 4, y), false);
	s.frame(ImVec2(left + 4, y), true);
	const int whileHeld = s.applied;
	for (int i = 1; i <= 40; ++i)
		s.frame(ImVec2(left + 4 + (right - left) * 0.6f * static_cast<float>(i) / 40.0f, y), true);
	check(s.applied == 0 && whileHeld == 0, "while the slider is dragged, nothing is applied");
	check(s.inUse == 1.0f, "  and the setting in use stays as it was");
	s.frame(ImVec2(left + 4 + (right - left) * 0.6f, y), false);
	s.frame(rest, false);
	check(s.applied == 1, "let go: applied once");
	check(s.inUse > 1.05f && s.inUse < 1.35f, "  with where it was let go");
	for (int i = 0; i < 10; ++i)
		s.frame(rest, false);
	check(s.applied == 1, "  and not again after");

	ImGui::DestroyContext();
	std::printf(failed ? "%d failed\n" : "all passed\n", failed);
	return failed ? 1 : 0;
}
