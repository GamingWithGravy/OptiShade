# OptiShade in-game menu, two builds of the same menu (see docs/decisions/ADR-005):
#   OptiShade.addon64 / .addon32  effects runtime add-on: serves the effects bridge,
#                                 and hosts the menu in effects-only installs
#   OptiShadeMenu.dll             drawn by Fusion Engine (when FUSION_ENGINE_SOURCE is set)
#
# Built against the effects runtime's add-on headers. EFFECTS_RUNTIME_SOURCE
# points at the pinned effects runtime source (fetched by
# scripts/fetch-component-sources.cjs); only its include/ and deps/imgui/
# headers are used. scripts/build-ingame-ui.cjs runs this for both bitnesses.

cmake_minimum_required(VERSION 3.24)
project(OptiShadeMenu LANGUAGES CXX)

set(EFFECTS_RUNTIME_SOURCE "" CACHE PATH "Pinned effects runtime source checkout")
if(NOT EXISTS "${EFFECTS_RUNTIME_SOURCE}/include/reshade.hpp")
  message(FATAL_ERROR "Set EFFECTS_RUNTIME_SOURCE to the effects runtime source checkout")
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# The menu itself, shared by both builds.
set(MENU_SOURCES
  src/benchmark.cpp
  src/bridge_client.cpp
  src/failures.cpp
  src/headset_panels.cpp
  src/flat_json.cpp
  src/looks.cpp
  src/menu.cpp
  src/monitor.cpp
  src/optimfg.cpp
  src/page_cockpit.cpp
  src/page_editor.cpp
  src/page_home.cpp
  src/page_keybinds.cpp
  src/page_effects.cpp
  src/page_monitoring.cpp
  src/page_neural.cpp
  src/page_performance.cpp
  src/page_settings.cpp
  src/setting_presets.cpp
  src/joystick.cpp
  src/companions.cpp
  src/perf_test.cpp
  src/settings.cpp
  src/theme.cpp
  src/toast.cpp
  src/splash.cpp
  src/update_check.cpp
  src/widgets.cpp
  src/i18n.cpp
  src/translations.gen.cpp
)

add_library(OptiShadeMenu SHARED
  ${MENU_SOURCES}
  src/host_effects.cpp
  src/bridge_server.cpp
  src/harness.cpp
  src/version.rc
)

target_include_directories(OptiShadeMenu PRIVATE
  "${EFFECTS_RUNTIME_SOURCE}/include"
  "${EFFECTS_RUNTIME_SOURCE}/deps/imgui"
)
target_compile_definitions(OptiShadeMenu PRIVATE
  WIN32_LEAN_AND_MEAN NOMINMAX _CRT_SECURE_NO_WARNINGS UNICODE _UNICODE ImTextureID=ImU64
  _SILENCE_CXX20_U8PATH_DEPRECATION_WARNING
)
target_compile_options(OptiShadeMenu PRIVATE /W4 /utf-8 /permissive- /Zc:char8_t-)

# Developer-only screenshot tour for the test host; never used for shipped builds.
option(OPTISHADE_HARNESS "Build the developer screenshot tour" OFF)
if(OPTISHADE_HARNESS)
  target_compile_definitions(OptiShadeMenu PRIVATE OPTISHADE_HARNESS)
endif()

if(CMAKE_SIZEOF_VOID_P EQUAL 8)
  set(ADDON_SUFFIX ".addon64")
else()
  set(ADDON_SUFFIX ".addon32")
endif()
set_target_properties(OptiShadeMenu PROPERTIES OUTPUT_NAME "OptiShade" SUFFIX "${ADDON_SUFFIX}")

# OptiShadeMenu.dll for Fusion Engine: the same menu, compiled against Fusion
# Engine's pinned UI library (same version and configuration) so it can share
# Fusion Engine's UI context.
set(FUSION_ENGINE_SOURCE "" CACHE PATH "Pinned upscaling runtime source checkout (OptiScaler folder)")
if(FUSION_ENGINE_SOURCE AND CMAKE_SIZEOF_VOID_P EQUAL 8)
  set(FUSION_IMGUI "${FUSION_ENGINE_SOURCE}/include/imgui")
  if(NOT EXISTS "${FUSION_IMGUI}/imgui.h")
    message(FATAL_ERROR "FUSION_ENGINE_SOURCE has no include/imgui/imgui.h")
  endif()
  add_library(OptiShadeMenuFusion SHARED
    ${MENU_SOURCES}
    src/host_fusion.cpp
    src/fusion_font_loader.cpp
    "${FUSION_IMGUI}/imgui.cpp"
    "${FUSION_IMGUI}/imgui_draw.cpp"
    "${FUSION_IMGUI}/imgui_tables.cpp"
    "${FUSION_IMGUI}/imgui_widgets.cpp"
    src/version.rc
  )
  target_include_directories(OptiShadeMenuFusion PRIVATE "${FUSION_IMGUI}")
  target_compile_definitions(OptiShadeMenuFusion PRIVATE
    OPTISHADE_FUSION_HOST WIN32_LEAN_AND_MEAN NOMINMAX _CRT_SECURE_NO_WARNINGS UNICODE _UNICODE
    _SILENCE_CXX20_U8PATH_DEPRECATION_WARNING
  )
  target_compile_options(OptiShadeMenuFusion PRIVATE /utf-8 /permissive- /Zc:char8_t-)
  set_target_properties(OptiShadeMenuFusion PROPERTIES OUTPUT_NAME "OptiShadeMenu")
  if(OPTISHADE_HARNESS)
    target_compile_definitions(OptiShadeMenuFusion PRIVATE OPTISHADE_HARNESS)
  endif()
  # Developer only: the menu's widgets driven without a window (tests/widgets_test.cpp).
  add_executable(WidgetsTest tests/widgets_test.cpp src/widgets.cpp src/theme.cpp src/fusion_font_loader.cpp src/i18n.cpp src/translations.gen.cpp
    "${FUSION_IMGUI}/imgui.cpp" "${FUSION_IMGUI}/imgui_draw.cpp" "${FUSION_IMGUI}/imgui_tables.cpp" "${FUSION_IMGUI}/imgui_widgets.cpp")
  target_include_directories(WidgetsTest PRIVATE "${FUSION_IMGUI}")
  target_compile_definitions(WidgetsTest PRIVATE IMGUI_ENABLE_STB_TRUETYPE OPTISHADE_FUSION_HOST WIN32_LEAN_AND_MEAN NOMINMAX _CRT_SECURE_NO_WARNINGS UNICODE _UNICODE)
  target_compile_options(WidgetsTest PRIVATE /utf-8 /permissive- /Zc:char8_t-)
  # Developer only: frame generation's multiplier guard (tests/mfg_guard_test.cpp).
  add_executable(MfgGuardTest tests/mfg_guard_test.cpp)
  # Developer only: when the graphics memory notice shows, and how long notices stay (tests/notice_test.cpp).
  add_executable(NoticeTest tests/notice_test.cpp)
  # Developer only: the in-game look for updates (tests/update_check_test.cpp; --online asks GitHub once).
  add_executable(UpdateCheckTest tests/update_check_test.cpp src/update_check.cpp)
  target_compile_definitions(UpdateCheckTest PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
  target_compile_options(UpdateCheckTest PRIVATE /utf-8 /permissive- /W4)
  # Developer only: every control of the whole menu, clicked, reverted and saved (tests/menu_test.cpp). It brings its own
  # notices, and the UI library is built with its hooks for tests.
  set(MENU_TEST_SOURCES ${MENU_SOURCES})
  list(REMOVE_ITEM MENU_TEST_SOURCES src/toast.cpp)
  add_executable(MenuTest tests/menu_test.cpp ${MENU_TEST_SOURCES} src/fusion_font_loader.cpp
    "${FUSION_IMGUI}/imgui.cpp" "${FUSION_IMGUI}/imgui_draw.cpp" "${FUSION_IMGUI}/imgui_tables.cpp" "${FUSION_IMGUI}/imgui_widgets.cpp")
  target_include_directories(MenuTest PRIVATE "${FUSION_IMGUI}")
  target_compile_definitions(MenuTest PRIVATE OPTISHADE_MENU_TEST IMGUI_ENABLE_STB_TRUETYPE IMGUI_ENABLE_TEST_ENGINE OPTISHADE_FUSION_HOST WIN32_LEAN_AND_MEAN NOMINMAX _CRT_SECURE_NO_WARNINGS UNICODE _UNICODE
    _SILENCE_CXX20_U8PATH_DEPRECATION_WARNING)
  target_compile_options(MenuTest PRIVATE /utf-8 /permissive- /Zc:char8_t-)
endif()
