cmake_minimum_required(VERSION 3.14)
project(nam_wrapper CXX)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(NAM_CORE "${CMAKE_CURRENT_SOURCE_DIR}/NeuralAmpModelerCore")
file(GLOB_RECURSE NAM_SOURCES "${NAM_CORE}/NAM/*.cpp")

# One OBJECT library: the core registers its architectures (WaveNet, LSTM, ...)
# via static initializers, which a static archive would silently drop at link time.
add_library(nam_wrapper OBJECT nam_wrapper.cpp ${NAM_SOURCES})
target_include_directories(nam_wrapper SYSTEM PUBLIC
  "${NAM_CORE}" "${NAM_CORE}/Dependencies/eigen" "${NAM_CORE}/Dependencies/nlohmann")
target_include_directories(nam_wrapper PUBLIC "${CMAKE_CURRENT_SOURCE_DIR}")
option(NAM_ENABLE_A2_FAST "Build the A2 fast-path WaveNet" ON)
if(NAM_ENABLE_A2_FAST)
  target_compile_definitions(nam_wrapper PUBLIC NAM_ENABLE_A2_FAST)
endif()

add_executable(nam-render nam_render.cpp $<TARGET_OBJECTS:nam_wrapper>)
target_include_directories(nam-render PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")

enable_testing()
add_executable(test_wrapper test_wrapper.cpp $<TARGET_OBJECTS:nam_wrapper>)
target_include_directories(test_wrapper SYSTEM PRIVATE "${NAM_CORE}/Dependencies/nlohmann")
target_include_directories(test_wrapper PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}")
add_test(NAME wrapper COMMAND test_wrapper
  "${CMAKE_CURRENT_SOURCE_DIR}/testdata" $<TARGET_FILE:nam-render> "${CMAKE_CURRENT_BINARY_DIR}/scratch")
