#!/bin/sh
# Builds site/gravel.wasm from Gravel's source. Usage: engine/build.sh /path/to/gravel
set -e
cd "$(dirname "$0")/.."
G="${1:?path to a Gravel checkout}"
em++ -O3 -std=c++20 -fno-exceptions -fno-rtti -I"$G/include" \
  engine/engine.cpp "$G/src/core/array_graph.cpp" "$G/src/core/dijkstra.cpp" "$G/src/core/four_heap.cpp" \
  -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH -sINITIAL_MEMORY=64MB -sMAXIMUM_MEMORY=1GB \
  -sEXPORTED_FUNCTIONS=_setup,_ready,_search,_from_ptr,_to_ptr,_seconds_ptr,_oneway_ptr,_closed_ptr,_distance_ptr,_previous_ptr,_malloc,_free \
  -o site/gravel.wasm
ls -la site/gravel.wasm
