// OptiShade add-on for the effects runtime (OptiShade.addon64 / .addon32).
//
// Always: serves the effects bridge, so OptiShade's menu can reach Image Effects.
// Effects-only installs (no Fusion Engine): also hosts the menu itself.
#include "bridge_client.h"
#include "bridge_server.h"
#include "menu.h"
#include "i18n.h"

#include <Windows.h>

extern "C" __declspec(dllexport) const char *NAME = "OptiShade";
extern "C" __declspec(dllexport) const char *DESCRIPTION = "The OptiShade menu for Image Effects: looks, the Look editor and snapshots.";

#ifdef OPTISHADE_HARNESS
namespace optishade::harness { void start(Menu &menu, Host &host); }
#endif

namespace optishade
{
	namespace
	{
		class EffectsHost final : public Host
		{
		public:
			void set_runtime(reshade::api::effect_runtime *runtime) { _runtime = runtime; }

			bool key_pressed(unsigned int vk) override { return _runtime && _runtime->is_key_pressed(vk); }
			bool key_down(unsigned int vk) override { return _runtime && _runtime->is_key_down(vk); }
			void block_input() override { if (_runtime) _runtime->block_input_next_frame(); }
			const char *api_name() override
			{
				if (!_runtime)
					return "Unknown API";
				switch (_runtime->get_device()->get_api())
				{
				case reshade::api::device_api::d3d9: return "DirectX 9";
				case reshade::api::device_api::d3d10: return "DirectX 10";
				case reshade::api::device_api::d3d11: return "DirectX 11";
				case reshade::api::device_api::d3d12: return "DirectX 12";
				case reshade::api::device_api::opengl: return "OpenGL";
				case reshade::api::device_api::vulkan: return "Vulkan";
				}
				return "Unknown API";
			}
			Effects &effects() override { return _effects; }
			FusionLink *fusion() override { return nullptr; }
			BridgeEffects &bridge_effects() { return _effects; }

		private:
			reshade::api::effect_runtime *_runtime = nullptr;
			BridgeEffects _effects;
		};

		Menu g_menu;
		EffectsHost g_host;

		// In Fusion Engine installs Fusion Engine draws the menu; this add-on only serves the bridge.
		bool fusion_menu_present()
		{
			return GetModuleHandleW(L"OptiShadeMenu.dll") != nullptr;
		}

		bool is_headset(reshade::api::effect_runtime *runtime);

		// A Flight Simulator view on another display: the look runs there and nothing of OptiShade's (the menu, the
		// bridge, snapshots) follows it.
		bool is_extra_view(reshade::api::effect_runtime *runtime)
		{
			using Ask = bool (*)(void *);
			static const auto ask = reinterpret_cast<Ask>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeIsExtraView"));
			return ask && ask(runtime);
		}

		void on_overlay(reshade::api::effect_runtime *runtime)
		{
			if (is_extra_view(runtime))
				return;
			// The headset's pictures follow the screen's through on_present; only screen pictures serve the menu.
			if (is_headset(runtime))
				return;
			if (!bridge::serve_screen(runtime) || fusion_menu_present())
				return;
			g_host.set_runtime(runtime);
			g_host.bridge_effects().refresh();
			g_menu.update(g_host);
			// The startup card in effects-only installs, after a moment of drawing.
			static int frames = 0;
			if (++frames == 120)
				// startup_notice translates the marked words (fusion_state's are translated already).
				g_menu.startup_notice(TR_MARK("Image Effects connected"), { { TR_MARK("Graphics"), g_host.api_name() }, { "Fusion Engine", fusion_state(g_menu.settings), false } });
			g_menu.draw_window(g_host);
			g_menu.draw_overlay();
		}

		// Effects on the headset's pictures, not the screen's.
		bool is_headset(reshade::api::effect_runtime *runtime)
		{
			using Ask = bool (*)(void *);
			static const auto ask = reinterpret_cast<Ask>(GetProcAddress(reshade::internal::get_reshade_module_handle(), "OptiShadeIsHeadset"));
			return ask && ask(runtime);
		}

		void on_present(reshade::api::effect_runtime *runtime)
		{
			if (is_extra_view(runtime))
				return;
			if (is_headset(runtime))
				bridge::serve_headset(runtime);
		}

		void on_screenshot(reshade::api::effect_runtime *runtime, const char *path)
		{
			if (is_extra_view(runtime))
				return;
			bridge::on_snapshot_saved(path);
		}

		bool on_open_overlay(reshade::api::effect_runtime *runtime, bool open, reshade::api::input_source)
		{
			if (is_extra_view(runtime))
				return open; // its stock menu never opens there either
			// In OptiShade's own install the effects runtime's stock menu never opens.
			return g_menu.block_stock_menu(open);
		}
	}
}

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID)
{
	using namespace optishade;
	switch (reason)
	{
	case DLL_PROCESS_ATTACH:
		if (!reshade::register_addon(module))
			return FALSE;
		g_menu.init(module);
		// This host draws with the effects runtime's own font, which has no Chinese, Japanese or Korean: English there.
		if (i18n::extra_font())
			i18n::set_language("en");
		g_host.bridge_effects().connect(bridge::bridge());
		reshade::register_event<reshade::addon_event::reshade_overlay>(&on_overlay);
		reshade::register_event<reshade::addon_event::reshade_open_overlay>(&on_open_overlay);
		reshade::register_event<reshade::addon_event::reshade_screenshot>(&on_screenshot);
		reshade::register_event<reshade::addon_event::reshade_present>(&on_present);
		reshade::register_event<reshade::addon_event::destroy_swapchain>([](reshade::api::swapchain *, bool) { bridge::drop_early_views(); });
		reshade::register_event<reshade::addon_event::destroy_effect_runtime>([](reshade::api::effect_runtime *runtime) { bridge::forget_runtime(runtime); if (!is_extra_view(runtime)) bridge::drop_early_views(); });
#ifdef OPTISHADE_HARNESS
		harness::start(g_menu, g_host);
#endif
		break;
	case DLL_PROCESS_DETACH:
		g_menu.settings.remember();
		reshade::unregister_addon(module);
		break;
	}
	return TRUE;
}
