// Fusion Engine builds its UI library with FreeType as the font loader. The menu
// DLL shares Fusion Engine's font atlas and never builds one itself, so it only
// needs the loader function to link; Fusion Engine's own loader does the work.
#include <imgui.h>

struct ImFontLoader;

namespace ImGuiFreeType
{
	IMGUI_API const ImFontLoader *GetFontLoader() { return nullptr; }
	IMGUI_API bool DebugEditFontBuilderFlags(unsigned int *) { return false; }
}
