// Effects bridge, add-on side (bridge_server.cpp).
#pragma once

#include "bridge_protocol.h"

namespace reshade::api { struct effect_runtime; }

namespace optishade::bridge
{
	// Each frame, on the effects runtime's thread: carry out queued commands, then refresh the snapshot.
	// The headset's effects (OptiShade's headset part) follow the screen's: called for every picture they are put on.
	void serve_headset(reshade::api::effect_runtime *runtime);
	void serve(reshade::api::effect_runtime *runtime);
	// Each frame, for every screen picture the effects are on. With several (a game's extra windows, instrument
	// pop-outs) only the main one, the largest, serves the menu; a window about its size shows the same look, a
	// much smaller one none.
	// True for the main one, the picture the menu is drawn on.
	bool serve_screen(reshade::api::effect_runtime *runtime);
	// From the runtime's screenshot event (worker thread).
	void on_snapshot_saved(const char *path);

	// The render target views made for running the effects before Fusion Engine draws the menu, let go with the swapchain.
	void drop_early_views();
	// A runtime let go of (its swap chain went): the menu no longer runs the effects early on it.
	void forget_runtime(reshade::api::effect_runtime *runtime);
	// The bridge, for a menu in this same add-on.
	const OptiShadeEffectsBridge *bridge();
}
