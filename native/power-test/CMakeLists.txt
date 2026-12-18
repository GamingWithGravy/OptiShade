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
