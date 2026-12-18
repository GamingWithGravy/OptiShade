cmake_minimum_required(VERSION 3.24)
project(OptiShadeCoreV1 VERSION 0.2.0 LANGUAGES C CXX)

if(NOT WIN32 OR NOT CMAKE_SIZEOF_VOID_P EQUAL 8)
  message(FATAL_ERROR "OptiShade Core currently targets Windows x64 only.")
endif()

set(CMAKE_C_STANDARD 17)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(OUTPUT_DIR "${CMAKE_BINARY_DIR}/bin")

add_library(OptiShadeCore SHARED
  src/optishade_core.c
  src/optishade_graphics.cpp
)
target_include_directories(OptiShadeCore PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}/include")
target_compile_definitions(OptiShadeCore PRIVATE OPTISHADE_CORE_EXPORTS WIN32_LEAN_AND_MEAN NOMINMAX)
target_compile_options(OptiShadeCore PRIVATE /W4 /WX /sdl /GS /guard:cf /permissive- /EHsc)
target_link_options(OptiShadeCore PRIVATE /guard:cf)
target_link_libraries(OptiShadeCore PRIVATE d3d12 dxgi d3dcompiler)
set_target_properties(OptiShadeCore PROPERTIES
  OUTPUT_NAME "OptiShadeCore"
  RUNTIME_OUTPUT_DIRECTORY "${OUTPUT_DIR}"
  LIBRARY_OUTPUT_DIRECTORY "${OUTPUT_DIR}"
  ARCHIVE_OUTPUT_DIRECTORY "${OUTPUT_DIR}"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${OUTPUT_DIR}"
  LIBRARY_OUTPUT_DIRECTORY_RELEASE "${OUTPUT_DIR}"
  ARCHIVE_OUTPUT_DIRECTORY_RELEASE "${OUTPUT_DIR}"
)

add_executable(OptiShadeCoreHost tests/core_host.c)
target_link_libraries(OptiShadeCoreHost PRIVATE OptiShadeCore)
target_compile_options(OptiShadeCoreHost PRIVATE /W4 /WX /sdl /GS /guard:cf)
target_link_options(OptiShadeCoreHost PRIVATE /guard:cf)
set_target_properties(OptiShadeCoreHost PROPERTIES
  RUNTIME_OUTPUT_DIRECTORY "${OUTPUT_DIR}"
  RUNTIME_OUTPUT_DIRECTORY_RELEASE "${OUTPUT_DIR}"
)

enable_testing()
add_test(NAME OptiShadeCoreAbiSelfTest COMMAND OptiShadeCoreHost "${CMAKE_BINARY_DIR}/core-gpu-test.ppm")
