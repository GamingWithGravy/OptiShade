# Developer only: hooks placed from two threads at once, and a hook placed on itself. Nothing here is shipped.
#   cmake -S native/hook-test -B <build> -DOPTISHADE_FUSION_SOURCE=<patched upscaling runtime source>
cmake_minimum_required(VERSION 3.24)
project(OptiShadeHookTest LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded")
set(OPTISHADE_FUSION_SOURCE "" CACHE PATH "Patched upscaling runtime source")
add_executable(HookTest hook_test.cpp)
target_include_directories(HookTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler/include/detours")
target_link_directories(HookTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler/library/detours")
target_link_libraries(HookTest PRIVATE detours)
target_compile_definitions(HookTest PRIVATE NOMINMAX)
target_compile_options(HookTest PRIVATE /W4 /utf-8 /EHsc)
target_link_options(HookTest PRIVATE /INCREMENTAL:NO)

# The multiplier picked for the game on RTX 20 and 30 (GameFramesTest), and when frame generation follows the pilot's head in X-Plane's cockpit.
add_executable(GameFramesTest game_frames_test.cpp)
target_include_directories(GameFramesTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler")
target_compile_options(GameFramesTest PRIVATE /W4 /utf-8 /EHsc)

add_executable(TurnTest turn_test.cpp)
target_include_directories(TurnTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler")
target_compile_options(TurnTest PRIVATE /W4 /utf-8 /EHsc)
