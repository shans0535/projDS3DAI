cmake_minimum_required(VERSION 3.20)
project(formai_geometry_occt LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(OCCT_ROOT "" CACHE PATH "Path to the extracted OCCT SDK")
if(NOT EXISTS "${OCCT_ROOT}/inc/BRepPrimAPI_MakeBox.hxx")
  message(FATAL_ERROR "Set OCCT_ROOT to the extracted OCCT 8.0.1 SDK")
endif()

set(OCCT_LIB_DIR "${OCCT_ROOT}/win64/vc14/lib")
add_executable(formai-geometry-occt src/main.cpp)
target_include_directories(formai-geometry-occt PRIVATE
  "${OCCT_ROOT}/inc"
  "${CMAKE_CURRENT_SOURCE_DIR}/third_party"
)
target_compile_definitions(formai-geometry-occt PRIVATE NOMINMAX WIN32_LEAN_AND_MEAN)
if(MSVC)
  target_compile_options(formai-geometry-occt PRIVATE /W4 /WX /permissive- /EHsc)
else()
  target_compile_options(formai-geometry-occt PRIVATE -Wall -Wextra -Wpedantic -Werror)
endif()
target_link_directories(formai-geometry-occt PRIVATE "${OCCT_LIB_DIR}")
target_link_libraries(formai-geometry-occt PRIVATE
  TKernel TKMath TKG2d TKG3d TKGeomBase TKBRep TKGeomAlgo TKTopAlgo
  TKPrim TKBO TKBool TKShHealing TKMesh TKOffset TKFillet
)

include(CTest)
if(BUILD_TESTING)
  add_test(NAME geometry-occt-self-test COMMAND formai-geometry-occt --self-test)
endif()
