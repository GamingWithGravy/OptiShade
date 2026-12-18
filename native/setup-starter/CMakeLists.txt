# Small Windows helpers, built by scripts/package-tester.cjs:
#   "OptiShade Setup <version>.exe"  the whole download in one file (single_installer.cpp)
#   "OptiShade Setup.exe"    starts OptiShade.exe --setup
#   "OptiShade Cleanup.exe"  finishes uninstalling after OptiShade has closed
# Both run as the signed-in user (see setup_starter.manifest) and have no window.

cmake_minimum_required(VERSION 3.24)
project(OptiShadeHelpers LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")

add_executable(SetupStarter WIN32 setup_starter.cpp setup_starter.manifest)
set_target_properties(SetupStarter PROPERTIES OUTPUT_NAME "OptiShade Setup")
target_compile_definitions(SetupStarter PRIVATE UNICODE _UNICODE)
target_compile_options(SetupStarter PRIVATE /W4 /WX)

add_executable(Cleanup WIN32 cleanup.cpp setup_starter.manifest)
set_target_properties(Cleanup PROPERTIES OUTPUT_NAME "OptiShade Cleanup")
target_compile_definitions(Cleanup PRIVATE UNICODE _UNICODE)
target_compile_options(Cleanup PRIVATE /W4 /WX)

add_executable(SingleInstaller WIN32 single_installer.cpp setup_starter.manifest)
set_target_properties(SingleInstaller PROPERTIES OUTPUT_NAME "OptiShade Single Installer")
target_compile_definitions(SingleInstaller PRIVATE UNICODE _UNICODE _WIN32_WINNT=0x0A00)
target_compile_options(SingleInstaller PRIVATE /W4 /WX)
target_sources(SingleInstaller PRIVATE helpers.rc)

# The helpers carry OptiShade's icon.
target_sources(SetupStarter PRIVATE helpers.rc)
target_sources(Cleanup PRIVATE helpers.rc)

# Packaging tool (not shipped): puts OptiShade's icon on OptiShade.exe.
add_executable(SetIcon set_icon.cpp)
set_target_properties(SetIcon PROPERTIES OUTPUT_NAME "set-icon")
target_compile_definitions(SetIcon PRIVATE UNICODE _UNICODE)
target_compile_options(SetIcon PRIVATE /W4 /WX)

# Packaging tool (not shipped): OptiShade's version information on every .exe of a package.
add_executable(SetVersion set_version.cpp)
set_target_properties(SetVersion PROPERTIES OUTPUT_NAME "set-version")
target_compile_definitions(SetVersion PRIVATE UNICODE _UNICODE)
target_compile_options(SetVersion PRIVATE /W4 /WX)

# "OptiShade NVIDIA Settings.exe": one game's NVIDIA driver profile and the card's power limits, run by
# the launcher's NVIDIA settings page only. Built against NVIDIA's NVAPI SDK, pinned in
# components/nvapi-sdk and fetched by scripts/fetch-nvapi-sdk.cjs.
set(NVAPI_SDK_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../../delete when work is complete/component-sources/nvapi" CACHE PATH "NVIDIA NVAPI SDK")
add_executable(NvidiaSettings nvidia_settings.cpp setup_starter.manifest helpers.rc)
set_target_properties(NvidiaSettings PROPERTIES OUTPUT_NAME "OptiShade NVIDIA Settings")
target_compile_definitions(NvidiaSettings PRIVATE UNICODE _UNICODE)
target_include_directories(NvidiaSettings SYSTEM PRIVATE "${NVAPI_SDK_DIR}")
target_link_libraries(NvidiaSettings PRIVATE "${NVAPI_SDK_DIR}/amd64/nvapi64.lib")
target_compile_options(NvidiaSettings PRIVATE /W4 /WX /external:W0)
