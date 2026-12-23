# Developer only: the power guard against stand-in cards and games. Nothing here is shipped.
#   cmake -S native/power-test -B <build> -DOPTISHADE_FUSION_SOURCE=<patched upscaling runtime source>
cmake_minimum_required(VERSION 3.24)
project(OptiShadePowerTest LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(OPTISHADE_FUSION_SOURCE "" CACHE PATH "Patched upscaling runtime source")
add_executable(PowerTest power_test.cpp)
target_include_directories(PowerTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler/misc")
target_compile_definitions(PowerTest PRIVATE NOMINMAX)
target_compile_options(PowerTest PRIVATE /W4 /utf-8)

# Dark scenes: the built shader on pictures of day and night, on the software renderer (no graphics card used)
add_executable(NightTest night_test.cpp)
target_include_directories(NightTest PRIVATE "${OPTISHADE_FUSION_SOURCE}/OptiScaler/shaders/dlssnr")
target_compile_definitions(NightTest PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
target_compile_options(NightTest PRIVATE /W4 /utf-8)
target_link_libraries(NightTest PRIVATE d3d12 dxgi)
