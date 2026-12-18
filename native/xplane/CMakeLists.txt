# OptiShade's X-Plane plugin (win.xpl), and developer-only stand-ins to test it without X-Plane.
cmake_minimum_required(VERSION 3.24)
project(OptiShadeXPlane LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

add_library(OptiShadeXPlane SHARED plugin.cpp version.rc)
set_target_properties(OptiShadeXPlane PROPERTIES OUTPUT_NAME "win" SUFFIX ".xpl")
target_compile_definitions(OptiShadeXPlane PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
target_compile_options(OptiShadeXPlane PRIVATE /W4 /WX /utf-8)

# Never shipped: a stand-in for X-Plane's plugin library, and a Vulkan window that draws a known scene.
set(OPTISHADE_VULKAN_HEADERS "" CACHE PATH "Vulkan headers")
if(OPTISHADE_VULKAN_HEADERS)
  add_library(FakeXplm SHARED test/fake_xplm.cpp)
  set_target_properties(FakeXplm PROPERTIES OUTPUT_NAME "XPLM_64")
  target_compile_options(FakeXplm PRIVATE /W4 /utf-8)
  add_executable(XPlaneTest test/xplane_window.cpp)
  set_target_properties(XPlaneTest PROPERTIES OUTPUT_NAME "X-Plane")
  target_include_directories(XPlaneTest SYSTEM PRIVATE "${OPTISHADE_VULKAN_HEADERS}")
  target_compile_definitions(XPlaneTest PRIVATE WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE)
  target_compile_options(XPlaneTest PRIVATE /W4 /utf-8)
endif()
