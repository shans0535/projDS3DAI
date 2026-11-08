cmake_minimum_required(VERSION 3.20)
project(formai_render_worker LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(RENDER_PRESET_CATALOG "${CMAKE_CURRENT_SOURCE_DIR}/../../src/render-presets.json")
file(READ "${RENDER_PRESET_CATALOG}" RENDER_PRESET_CATALOG_JSON)
function(read_render_catalog out path)
  string(JSON value ERROR_VARIABLE error GET "${RENDER_PRESET_CATALOG_JSON}" ${path} ${ARGN})
  if(error)
    message(FATAL_ERROR "Invalid render preset catalog path ${path}: ${error}")
  endif()
  set(${out} "${value}" PARENT_SCOPE)
endfunction()
read_render_catalog(RENDER_CATALOG_SCHEMA_VERSION schemaVersion)
read_render_catalog(RENDER_MINIMUM_WIDTH bounds width minimum)
read_render_catalog(RENDER_MAXIMUM_WIDTH bounds width maximum)
read_render_catalog(RENDER_MINIMUM_HEIGHT bounds height minimum)
read_render_catalog(RENDER_MAXIMUM_HEIGHT bounds height maximum)
read_render_catalog(RENDER_MINIMUM_SAMPLE_LIMIT bounds sampleLimit minimum)
read_render_catalog(RENDER_MAXIMUM_SAMPLE_LIMIT bounds sampleLimit maximum)
read_render_catalog(RENDER_MINIMUM_PATH_DEPTH bounds maxPathDepth minimum)
read_render_catalog(RENDER_MAXIMUM_PATH_DEPTH bounds maxPathDepth maximum)
read_render_catalog(RENDER_MINIMUM_PROGRESSIVE_INTERVAL_MS bounds progressiveIntervalMs minimum)
read_render_catalog(RENDER_MAXIMUM_PROGRESSIVE_INTERVAL_MS bounds progressiveIntervalMs maximum)
read_render_catalog(RENDER_PREVIEW_SAMPLE_LIMIT presets preview defaults sampleLimit)
read_render_catalog(RENDER_PREVIEW_PATH_DEPTH presets preview defaults maxPathDepth)
read_render_catalog(RENDER_PREVIEW_PROGRESSIVE_INTERVAL_MS presets preview defaults progressiveIntervalMs)
read_render_catalog(RENDER_FINAL_SAMPLE_LIMIT presets final defaults sampleLimit)
read_render_catalog(RENDER_FINAL_PATH_DEPTH presets final defaults maxPathDepth)
read_render_catalog(RENDER_FINAL_PROGRESSIVE_INTERVAL_MS presets final defaults progressiveIntervalMs)
configure_file(src/render_preset_catalog.hpp.in generated/render_preset_catalog.hpp @ONLY)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${RENDER_PRESET_CATALOG}")

add_executable(formai-render-worker src/main.cpp)
target_include_directories(formai-render-worker PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/../geometry-occt/third_party"
  "${CMAKE_CURRENT_BINARY_DIR}/generated"
)
target_compile_definitions(formai-render-worker PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN UNICODE _UNICODE)
if(MSVC)
  target_compile_options(formai-render-worker PRIVATE /W4 /WX /permissive- /EHsc /utf-8)
else()
  target_compile_options(formai-render-worker PRIVATE -Wall -Wextra -Wpedantic -Werror)
endif()
if(WIN32)
  target_link_libraries(formai-render-worker PRIVATE shell32)
endif()

include(CTest)
if(BUILD_TESTING)
  add_executable(fake-luxcoreconsole tests/fake_luxcoreconsole.cpp)
  if(MSVC)
    target_compile_options(fake-luxcoreconsole PRIVATE /W4 /WX /permissive- /EHsc /utf-8)
  endif()
  add_test(NAME render-worker-self-test COMMAND formai-render-worker --self-test)
  add_test(
    NAME render-worker-integration
    COMMAND powershell -NoProfile -ExecutionPolicy Bypass
      -File "${CMAKE_CURRENT_SOURCE_DIR}/tests/integration.ps1"
      -Worker "$<TARGET_FILE:formai-render-worker>"
      -FakeConsole "$<TARGET_FILE:fake-luxcoreconsole>"
      -Scene "${CMAKE_CURRENT_SOURCE_DIR}/tests/scene.json"
  )
endif()
