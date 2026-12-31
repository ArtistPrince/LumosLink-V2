#!/usr/bin/env bash
# Rebuilds app/turbo.wasm. Needs clang with the wasm32 target and lld (Ubuntu: apt install clang lld).
set -e
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -msimd128 -mbulk-memory -ffast-math -fno-builtin-memset -fno-builtin-memcpy -nostdlib -fvisibility=hidden \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,-z,stack-size=1048576 -Wl,--initial-memory=33554432 -Wl,--max-memory=1073741824 \
  -o ../app/turbo.wasm common.c enc.c dec.c fountain.c
ls -l ../app/turbo.wasm
# optional native library for the test bench in /bench
[ "$1" = native ] && gcc -O3 -march=native -ffast-math -shared -fPIC -o ../bench/ll.so common.c enc.c dec.c fountain.c -lm || true
