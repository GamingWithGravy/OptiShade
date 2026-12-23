# Developer-only test window for OptiShade's menu inside Fusion Engine
# (scripts/run-fusion-menu-test.cjs). Never shipped.
cmake_minimum_required(VERSION 3.24)
project(OptiShadeFusionTest LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
add_executable(OptiShadeFusionTest fusion_test_window.cpp)
target_compile_definitions(OptiShadeFusionTest PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
target_compile_options(OptiShadeFusionTest PRIVATE /W4 /utf-8)

add_executable(OptiShadeFusionTest12 fusion_test_window_dx12.cpp)
target_compile_definitions(OptiShadeFusionTest12 PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
target_compile_options(OptiShadeFusionTest12 PRIVATE /W4 /utf-8)

# A swap chain on a queue the effects runtime never saw, on the software renderer
add_executable(OptiShadeQueueTest queue_test.cpp)
target_compile_definitions(OptiShadeQueueTest PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
target_compile_options(OptiShadeQueueTest PRIVATE /W4 /utf-8)

# Vulkan: headers only, the loader is found at run time.
set(OPTISHADE_VULKAN_HEADERS "" CACHE PATH "Vulkan headers (component-sources/vulkan-headers/include)")
if(OPTISHADE_VULKAN_HEADERS)
  add_executable(OptiShadeFusionTestVk fusion_test_window_vulkan.cpp)
  target_include_directories(OptiShadeFusionTestVk SYSTEM PRIVATE "${OPTISHADE_VULKAN_HEADERS}" "${OPTISHADE_NGX_HEADERS}")
  target_compile_definitions(OptiShadeFusionTestVk PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
  target_compile_options(OptiShadeFusionTestVk PRIVATE /W4 /utf-8)
endif()

# DirectX 11 with DLSS: NVIDIA's headers only (the pinned upscaling runtime source), answered by Fusion Engine at run time.
set(OPTISHADE_NGX_HEADERS "" CACHE PATH "NGX headers (component-sources/upscaling-runtime/external/nvngx_dlss_sdk)")
if(OPTISHADE_NGX_HEADERS)
  add_executable(OptiShadeFusionTest11 fusion_test_window_dx11_dlss.cpp)
  target_include_directories(OptiShadeFusionTest11 SYSTEM PRIVATE "${OPTISHADE_NGX_HEADERS}")
  target_compile_definitions(OptiShadeFusionTest11 PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
  target_compile_options(OptiShadeFusionTest11 PRIVATE /W4 /utf-8)

  # DirectX 12 with DLSS or its own TAA, changing between them
  add_executable(OptiShadeFusionTest12Dlss fusion_test_window_dx12_dlss.cpp)
  target_include_directories(OptiShadeFusionTest12Dlss SYSTEM PRIVATE "${OPTISHADE_NGX_HEADERS}" "${OPTISHADE_NGX_HEADERS}/../streamline")
  target_compile_definitions(OptiShadeFusionTest12Dlss PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
  target_compile_options(OptiShadeFusionTest12Dlss PRIVATE /W4 /utf-8)

  # The same window as a game with NVIDIA's Streamline 2.2.1 (Microsoft Flight Simulator 2020's), from NVIDIA's repository
  set(OPTISHADE_SL22_HEADERS "" CACHE PATH "Streamline 2.2.1 headers (component-downloads/streamline-2.2.1/include)")
  if(OPTISHADE_SL22_HEADERS)
    add_executable(OptiShadeFusionTest12Sl22 fusion_test_window_dx12_dlss.cpp)
    target_include_directories(OptiShadeFusionTest12Sl22 SYSTEM PRIVATE "${OPTISHADE_NGX_HEADERS}" "${OPTISHADE_SL22_HEADERS}")
    target_compile_definitions(OptiShadeFusionTest12Sl22 PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE OPTISHADE_SL22)
    target_compile_options(OptiShadeFusionTest12Sl22 PRIVATE /W4 /utf-8)
  endif()
endif()
