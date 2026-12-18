// Where the menu is running: drawn by Fusion Engine (host_fusion.cpp) or by
// the effects runtime in effects-only installs (host_effects.cpp).
#pragma once

#include "effects.h"
#include "fusion_link.h"

namespace optishade
{
	class Host
	{
	public:
		virtual ~Host() = default;
		// True on the frame the key goes down / while it's held. Keys are Windows virtual-key codes.
		virtual bool key_pressed(unsigned int vk) = 0;
		virtual bool key_down(unsigned int vk) = 0;
		// Keep game input away while the menu is open (Fusion Engine does this itself).
		virtual void block_input() = 0;
		virtual const char *api_name() = 0;
		virtual Effects &effects() = 0;
		// Fusion Engine's settings and status; null in effects-only installs.
		virtual FusionLink *fusion() = 0;
	};
}
