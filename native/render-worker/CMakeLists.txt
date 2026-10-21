cmake_minimum_required(VERSION 3.20)
project(formai_render_worker LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

add_executable(formai-render-worker src/main.cpp)
target_include_directories(formai-render-worker PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/../geometry-occt/third_party"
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
