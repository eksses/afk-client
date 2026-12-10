# The Node runtime, without React Native.
#
# `libnode.so` is taken straight from the nodejs-mobile package and packaged
# next to the app's own libraries, so the loader finds it with no path games.
cmake_minimum_required(VERSION 3.18)
project(afknode CXX)

add_library(afk-node SHARED node-jni.cpp ../../../../scripts/vendor/rn-bridge.cpp)

target_include_directories(afk-node PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/../../../../scripts/vendor
  ${CMAKE_CURRENT_SOURCE_DIR}/../../../../node/libnode/include/node)

add_library(libnode SHARED IMPORTED)
set_target_properties(libnode PROPERTIES
  IMPORTED_LOCATION ${CMAKE_CURRENT_SOURCE_DIR}/../../../../node/libnode/bin/${ANDROID_ABI}/libnode.so)

find_library(log-lib log)
target_link_libraries(afk-node libnode ${log-lib})
target_compile_options(afk-node PRIVATE -O2 -fvisibility=hidden)
target_compile_definitions(afk-node PRIVATE NODE_MAJOR_VERSION=18)
